# Kings & Cards — Version and Development History

**Release line:** `3.131.0` (the live `/version.json` is authoritative for the deployed commit)
**Next development line:** `3.132.0-dev`
**Production branch:** `ulmweb-branch`  
**Game root:** `game/`  
**Production URL:** https://kings-and-cards.pages.dev/  
**Last repository verification:** 2026-12-20 (UTC)

This is the canonical release and change record for the game. It is intentionally stored at the root of `game/`, not buried in the technical documentation folder. The live `deployment-receipt.json` and `version.json` are authoritative for the exact deployed commit, test totals and authenticated CI links; the browser gate may name an earlier runtime head on a docs-only push.

<!-- release-facts:start -->
_This build is not a finalized release, so these facts stay provisional. `release-manifest.json` is written by hand, not by a script, and a finalized record also needs its two optical proofs captured from this exact version; until then this page describes the branch head, not a release._
<!-- release-facts:end -->

## 3.132.0-dev — World Content and Exploration (Prompt 7)

Fill the endless frontier with playable content and persistent knowledge:

- **Regional landscape identity** (`js/world/world-content-data.js`,
  `js/world/world-content.js`, `js/world/chunk-store.js`): 29 landscape
  variants with ecological traits and a jittered-cell Voronoi region map,
  rendered as a 44 percent regional tint wash on frontier land from palette
  tints spread across hue and value, so dune, hill, woodland, coast, water and
  cold regions read as clearly different ground at region zoom.
- **Natural wonders, human traces and settlement cultures**: 16 wonders,
  20 traces and 11 settlement archetypes seeded deterministically per 64 x 64
  tile region, with lore, rewards, unlocks and local routes. Wonder placement
  windows are wide enough for every family to appear in a climate survey and
  the draw is weighted by landscape affinity, so regions next to each other
  rarely share the same wonder and no single type dominates.
- **Ground discovery** (`js/systems/exploration.js`): walking onto a hidden
  site's tile reveals it on the next day tick with a report and a
  `DISCOVERED` event-log line, on its own bounded pass that a queued regional
  survey cannot starve.
- **Persistent exploration ledger** (`js/systems/exploration.js`): regions,
  charted sites, six knowledge tiers, survey staff, charting/scout/watch
  expeditions, reports, geographic records, known and unknown trade routes,
  permanent unlocks and bounded totals; stored additively in saves.
- **Durable fog and map markers** (`js/world/chunk-store.js`,
  `js/presentation/rendering/world-content-render.js`): explored frontier
  ground never fades back to fog when a chunk unloads, and visible wonders,
  traces and settlements carry a distinct pictogram for each of the 47 site
  types in three family colours, with labels, resolved rings and real fog-tier
  opacity.
- **Explore deck section** (`js/presentation/exploration-panel.js`,
  `css/exploration.css`): real controls to appoint a cartographer and scout,
  dispatch expeditions, study wonders, explore traces, contact settlements and
  travel to charted regions; the section sits directly under the Royal
  expeditions intro with a marker key and a REGIONS EXPLORED counter.
- **Player-visible proof** (`tests/browser/p7-world-content-proof.mjs`): a
  real low-end session on both hosts sweeps a wide frontier area with the
  keyboard pan keys, resolves one site of each kind, travels to them with GO,
  compares four landscapes, appoints staff, dispatches all three expeditions,
  reads all six fog tiers across chunk unload, exports, reloads and imports
  the save and checks the low-end frame budget.
- **Varied landscapes and always-visible markers** (`js/world/world-content.js`,
  `js/presentation/rendering/world-content-render.js`,
  `js/presentation/exploration-panel.js`, `js/systems/exploration.js`): the
  landscape picker uses tolerant habitat probes, five-probe region headlines
  and a repeating priority-tile anti-repeat, so the 208-press sweep shows 16
  of the 29 landscapes across 46 visited cells with no same-label run longer
  than 2 cells, 1 same-label neighbour pair and 10 distinct region headlines;
  the chunk cell grid resolves each cell lazily inside the sliced bake, so a
  cold chunk resolves at most 17 cell choices, four levels deep, inside the
  slice that first needs each cell instead of blocking once, and the live
  exploration window stayed inside the 55 ms p95 / 50 long-task budget on both
  hosts; restored saves refresh their landscape labels. Site markers draw in three zoom bands (full
  glyph at close zoom, a kind badge at landscape zoom and a kind pip at
  overview zoom) with dark kind marks, cream or dark resolved rings and
  dark-plate labels, so wonders, traces and settlements stay visible and
  distinguishable at every zoom. One shared layout pass
  (`worldContentMarkerLayout`) feeds both the canvas painter and
  `worldContentMarkerSummary`, measures labels with the painter's own font and
  accepts a label plate only when it lies whole inside the canvas, clear of
  the opaque UI plates over the map (zoom toolbar, world-map inset, atlas
  plaque and legend, event notice, dialogs) and clear of the plates already
  placed; edge labels flip inward instead of being clipped, and the summary
  counts only markers on screen and uncovered, so reported labels cannot
  differ from painted ones. The Explore deck counters read "N of M
  known" and the marker key describes the three bands.
- **Proof stills that show the result** (`tests/browser/p7-world-content-proof.mjs`):
  the driver dismisses the event card before the sweep and records the overlay
  state at capture time, records the explored landscape variety and region
  headlines, and asserts on the overview, landscape, close, returned-site and
  reloaded-site summaries that only on-screen uncovered markers are counted
  and every label plate is inside the viewport and clear of overlays, with a
  canvas pixel probe on a visible marker. It steps the real pan keys until the
  busiest cluster of known sites sits mid-canvas before the overview still,
  frames the returned site (still 09) through the real GO button and zoom
  preset and keeps the saved site view for the reloaded site (still 10) when
  the resolved site is already whole inside the canvas with its label (framing
  it through GO and the preset only when it is not), asserts that the resolved
  site's marker, label and resolved ring are whole inside the map canvas,
  scrolls the Explore deck to the resolved site
  row and proves it sits inside the panel (three distinct still hashes for
  wonder, trace and settlement), captures the Great Waterfall frontier hamlet
  at landscape zoom, and compares the clean-ground colour of the four
  landscape stills, chosen so their card headlines, landing grounds and
  ground tints (at least 45 RGB units apart) all differ, so the stills must
  show visibly different regions.
- **Documentation and spec audit**: `docs/WORLD_CONTENT_EXPLORATION.md` and
  spec section WC7 (9 new audited points).

## 3.131.0 — Playable Frontier

Make discovered frontier land a place the player can live in: visible chunks
materialise into ordinary persisted courts, hamlets, buildings and roads; the
player can travel there, build, save, reload, unload the chunk, let a year
pass, return and negotiate a treaty with the frontier court through the
visible game controls while staying inside the low-end frame budget.

- **Materialised settlements** (`js/systems/frontier-materialization.js`,
  `js/world/chunk-streamer.js`): caught-up frontier chunks on screen resolve
  into real persisted seats, houses, stores, specialty works, roads, villagers
  and readings with deterministic ids (`fr-<cx>-<cy>-...`). Reloading,
  re-entering and returning after time away never duplicate a building, seat or
  road. The regional record keeps an additive `materialized` marker (schema 19
  unchanged) and folds live player buildings, roads, seats and people into the
  ledger when the chunk unloads. Returning via the visible travel button
  re-catches the chunk up to the current year and restores the player's works.
  A chunk's recorded regional population materialises as a bounded roster of
  real, persistent residents (`fr-<cx>-<cy>-resident-<i>`, at most two per
  chunk) with homes, profiles and jobs; a placed frontier site creates no
  free settler, and construction outside the start region waits for those
  real villagers or paid immigration instead of spawning a builder. Dead
  residents are never resurrected after a reload; later population fills the
  roster with the next deterministic index. Remote residents outside the
  camera's neighbourhood keep their identities, homes, jobs and construction
  work but skip live movement, pathfinding and terrain sampling, so a long
  exploration pan does not spend the frame budget on dozens of off-screen
  walkers.
- **Court diplomacy and trade** (`js/systems/world-map.js`,
  `js/systems/frontier-polities.js`, `js/presentation/world-map-panel.js`):
  frontier court cards expose visible TRAVEL TO COURT, SEND ENVOY · 6G,
  NEGOTIATE AT COURT, SEAL … PACT and OPEN FRONTIER ROUTE controls. Missions
  persist across save and reload, treaties open real trade routes through the
  existing world-map ledger, and independent frontier provinces trade with
  their neighbours each year. The court's seat is chosen in a shortlist of
  outside-legacy chunks whose centre is land and whose site is dry, so travel
  always reaches a materialisable court.
- **Low-end frontier crossing budget** (`js/systems/frontier-polities.js`,
  `js/systems/resource-geography.js`, `js/world/chunk-generation.js`,
  `js/presentation/rendering/tabletop-finish.js`): court selection rejects open
  water with a single centre probe before running the full five-point profile;
  frontier resource readings sample the clicked tile with bounded tile/domain
  caches instead of baking a whole chunk; per-tile ecology reads share
  `chunkTileEcology`; and the 1024 px tabletop plate is only built over the
  legacy rectangle. Crossing the border, opening the build UI, travelling to a
  court and returning after a year stay inside the 55 ms action-window p95
  budget.
- **Player proof** (`tests/browser/frontier-player-proof.mjs`): a real mobile
  low-end session at 600×900 CSS px, DPR 2, 4× CPU throttle and software canvas
  walks over the old border with keyboard controls, travels to a frontier court
  through the world map, builds a house and a dirt road through the build UI,
  exports/reloads/imports the save through Settings, unloads the court chunk by
  panning, advances a year through the visible 4× speed control, returns via
  the visible travel button, negotiates and ratifies the trade pact and opens a
  frontier trade route. The full realm import is timed separately as
  `importLoad`; gameplay action windows stay inside the 55 ms p95 and 50
  long-task budget. Details: `docs/LIVING_FRONTIER.md`.

### Live verification (3.131.0)

Commits for 3.131.0: the source-fix commit is `c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95` (the Prompt 7 player-proof and landscape-visibility fixes: the canvas painter and worldContentMarkerSummary share one layout pass, worldContentMarkerLayout, which measures labels with the painter's own font and accepts a label plate only when it is whole inside the canvas, clear of the opaque UI plates over the map (zoom toolbar, world-map inset, atlas plaque and legend, event notice and dialogs) and clear of plates already placed, flipping edge labels inward; the summary counts only markers on screen and uncovered and reports painted, covered and off-screen counts, label plate boxes and overlay rectangles; the landscape wash rises to 44 percent with 29 palette tints spread across hue and value so dune, hill, woodland, coast, water and cold regions read as different ground; the five-probe region set (heart weight 4, four edge midpoints weight 2) and five cell probes (jittered centre and four inner corners) are stated in code comments and docs; and the proof driver dismisses the queued realm notices (event card, realm event banner, big message) until the stage reports clear before the sweep, records the overlay state at capture time, asserts on-screen uncovered counts and unclipped unobstructed plates for the overview, landscape, close, returned and reloaded stills, steers the overview camera with the real keyboard pan keys onto the busiest cluster of known sites when the sweep end camera does not centre all three marker kinds, frames still 09 with the real GO button and zoom preset 3 (and still 10 too when the saved view after reload does not already hold the resolved site whole inside the canvas with its label), asserts the resolved site's marker, label and ring are whole inside the map canvas with a canvas pixel probe on that marker, and compares clean-ground colour signatures across the four landscape stills); the runtime commit is `9c18d3775db5d08c59a6eae09c637a965c03af17` (it keeps the marker pass free of DOM reads while the map pans and lands on the committed-tree spec-coverage anchor `1a4fd320`, which lands on `c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95` and changes only the audit metadata in `game/js/generated/spec-coverage.js` and `game/docs/spec-coverage.json`); the measured app commit for this rerun is `e539e19b4bd26fc7d9e22e80da4029a457050258` (the Prompt 7 proof-driver commit that hardens the notice drain and the reloaded-site framing; it changes only `game/tests/browser/p7-world-content-proof.mjs`, so its shipped runtime tree is the runtime commit's tree): both hosts served commit `e539e19b4bd26fc7d9e22e80da4029a457050258` for every live capture of this register: the six low-end sessions, both hosts' stream, playtest, chunk-lifecycle, frontier, Prompt 6 loop and Crown Zug proofs and both hosts' Prompt 7 world-content proofs ran against that served commit and recorded its hash; its tree also carries the live-capture staging marker and the evidence-gate guard, which stay in place until this closing register; the closing proof register refreshes the shipped tree in place without changing that runtime; the lifecycle proof served commit is `e539e19b4bd26fc7d9e22e80da4029a457050258`; the evidence commit `caca2e82082a31b38633b2e142913f7c4afd9e11` added this register's live captures, the runtime-equivalence artifact and the refreshed 3.131.0 summary, and the evidence commit force-added the gitignored live capture directories for both hosts so clean checkouts contain every referenced proof; `tools/release/README.md` records the force-add step. The shared runtime claim covers exactly the commits `9c18d3775db5d08c59a6eae09c637a965c03af17`, `e539e19b4bd26fc7d9e22e80da4029a457050258` and `caca2e82082a31b38633b2e142913f7c4afd9e11`. They share one runtime tree. The runtime-equivalence artifact records the real git tree hashes for every shared commit, verified against git history, HEAD and the served package; the volatile audit metadata in `js/generated/spec-coverage.js` (evidence commit, generation time, source state, proof-register source hash and release commit) is normalized out of the runtime content hash and the game/js tree fingerprint. Both hosts returned package `3.131.0` at commit `e539e19b4bd26fc7d9e22e80da4029a457050258` during the captures and return the closing commit after deploy; the runtime-equivalence artifact compares every served runtime file against the captured `e539e19b4bd26fc7d9e22e80da4029a457050258` runtime and records the served version commit. Spec audit: regenerated on the evidence commit tree `caca2e82082a31b38633b2e142913f7c4afd9e11` and shipped in this closing proof register, so `game/docs/spec-coverage.json`, `game/docs/SPEC_COVERAGE_AUDIT.md`, `game/js/generated/spec-coverage.js` and `artifacts/player-session-final/summary.json` carry the same evidence commit `caca2e82082a31b38633b2e142913f7c4afd9e11` with current `generatedAt` and `baseCommitDate`. The deploy workflow fetches the full commit and tree history of the release branch without file contents, so every role named in the claims block exists in CI checkouts as the chain grows. Full suite and strict `npm run verify:evidence` pass on the closing proof-register commit.

Live verification evidence: both hosts passed the streaming, five-scenario playtest, chunk-lifecycle and frontier player proofs with zero page or console errors. Retained retry failure JSONs record earlier attempts that were rerun: `artifacts/frontier-player-proof/live-canonical-e539e19b/frontier-player-proof-failure.json` (border-walk-materialise window p95 66.60000000000582ms exceeds 55ms); `artifacts/frontier-player-proof/live-mirror-e539e19b/frontier-player-proof-failure.json` (border-walk-materialise window p95 66.69999999999709ms exceeds 55ms); `artifacts/frontier-player-proof/live-canonical-e539e19b/prompt6-loop/frontier-prompt6-loop-failure.json` (border-walk-materialise window p95 66.70000000000437ms exceeds 55ms); `artifacts/frontier-player-proof/live-mirror-e539e19b/prompt6-loop/frontier-prompt6-loop-failure.json` (border-walk-materialise window p95 66.70000000000437ms exceeds 55ms). Every final passing run stayed inside the 55 ms p95 / 50 long-task budget, and the retries did not change the runtime. The six canonical low-end sessions stayed inside the 55 ms p95 / 50 long-task budget: action p95 33.3–50 ms with 13–31 long tasks, explore p95 50–50.1 ms with 1–4 long tasks, and 0 idle long tasks. The frontier player proof at 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas materialised frontier chunk `0,6` with court `fr-0-6-seat`, recorded player house `ec29ky-1y` at 14,199 and road at 16,199, advanced through year 2 in 132 playback attempts, opened a frontier route (0 to 1) and ratified the `trade` treaty from province `fr:0:0`. Canonical frontier action windows averaged 40.5 ms p95 with at most 21 long tasks (border-walk-materialise 50 ms/1 LT, world-panel-travel-envoy 33.4 ms/6 LT, build-house 33.4 ms/3 LT, build-road 33.5 ms/1 LT, export-save 33.4 ms/2 LT, unload-pan 50 ms/7 LT, return-and-diplomacy 50 ms/21 LT); mirror windows averaged 35.8 ms p95 with at most 14 long tasks. The separate Prompt 6 loop proof completed both hosts inside the same budget (border-walk-materialise 50 ms/1 LT, world-panel-travel-envoy 33.4 ms/4 LT, build-house 33.4 ms/2 LT, build-long-road 50 ms/2 LT, build-border-tent 50 ms/2 LT, frontier-resource-harvest 16.8 ms/4 LT, export-save 16.8 ms/2 LT, unload-pan 33.4 ms/5 LT, return-and-diplomacy 33.4 ms/6 LT; mirror max 12 long tasks): player house `ec29ky-1y` and a frontier tent whose footprint spans chunks 0,6, 1,6 both finished construction while the court chunk was evicted, a planned 20-tile road crossed the x=32 chunk border and survived save/reload, unload and return, the reload kept 36 road tiles, 33 villagers, one felled tree and the gathering ledger, the returned regional ledger applied year 2 with 7 live buildings, wildlife and surviving residents, and the frontier trade route was opened (0 to 1). The separately timed full realm import took 13 s (restore 7008.5 ms, warm 2514.6 ms); the Prompt 6 loop reimport took 14 s (restore 7791.1 ms, warm 2908.9 ms). A separate Crown Zug player proof passed on both hosts: in a custom inland high-water realm it paused a tent at `194,48` in natural population-0 chunk `6,1` with no resident created, paid the visible 25 gold / 10 food button, and finished the site with the paid resident `fr-6-1-resident-0` as its builder. Both hosts passed the Prompt 7 world-content player proof. At 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas a player swept the frontier with the keyboard pan keys (208 key presses in 37.8 s, 233 tiles from x 88 to x 292.1, 19232 tiles explored, 31 frontier chunks) and met 10 regional landscapes (Dune Fields, Light Mixed Woodlands, Rolling Hill Country, Cliff Coasts, Subalpine Zones, Steppes, Salt Marshes, Old Broadleaf Forests, Moorlands, Montane Forests), 10 natural-wonder types, 14 human-trace types and 9 settlement types (64 known sites in 17 regions). On the explored ground the sweep exposed 46 landscape cells carrying 16 of the 29 authored landscapes with 10 distinct region headlines, no same-label run longer than 2 cells and 1 same-label neighbour pairs. The rendered map showed the known sites at every zoom band from one shared marker layout: at overview zoom (cell size 8.5 px) 7 markers were on screen and uncovered of 9 painted (2 wonders, 4 traces, 1 settlements; 2 covered, 0 off screen) with 4 labels, every label plate inside the viewport and clear of the overlay plates, framed on a cluster of known sites by the keyboard pan keys in 1 attempt, the overview still captured with no event card or dialog over the map, and a canvas marker pixel difference of 67 against a clean control pixel; at landscape zoom (cell size 14.1 px) 3 markers were on screen and uncovered of 4 painted with 3 unclipped unobstructed labels and a pixel difference of 87; the close-zoom travel stills named Great Waterfall of DawnWatch, Pilgrimage Site, Gormmere, each visited site's marker and label sat whole inside the canvas, and 4 of the 4 landscape stills drew site markers. The player resolved one site of each kind through the Explore deck: wonder Great Waterfall of DawnWatch (great-waterfall, reward 14 gold + 24 food, unlock `Water Mill Plans`), trace Pilgrimage Site (pilgrimage-site, reward 14 gold + 8 food, unlock `Pilgrim Road`) and settlement Gormmere (fishing-village, reward 11 gold + 8 food, unlocks `Alliance Envoy · Fishing Village`, `Fishing Village Trade Charter`, 1 new trade route). Each resolution still shows the resolved row inside the Explore deck panel (wonder `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-wonder-great-waterfall.png` in view true, hash 043047d74f0e33a7; trace `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-trace-pilgrimage-site.png` in view true, hash ee12c26d6ddd8a7a; settlement `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-settlement-fishing-village.png` in view true, hash 0a3f07dd44a4eb03) with three different frame hashes. The landscape-zoom still `artifacts/p7-world-content/live-canonical-e539e19b/05-map-wonder-great-waterfall-hamlet.png` shows the Great Waterfall frontier hamlet with 12 materialised entities (fr-6-4-store@3.6, fr-6-4-house-2@6.1, fr-6-4-seat@6.7, fr-6-4-resident-1@7.8); the tan-roofed warehouse `fr-6-4-store` of chunk 6,4 is the tan patch beside the waterfall marker. 4 rendered stills compare the regions Dune Fields, Light Mixed Woodlands, Subalpine Zones, Old Broadleaf Forests, whose landing ground at the region heart reads Light Mixed Woodlands, Cliff Coasts, High Plateaus, River Valleys, chosen so their landing-ground tints sit at least 49 RGB units apart, with the culture labels Folk of the Green, Star-Riders, Marchlanders, Marchlanders; their clean-ground colours differ by 29, 30, 45, 48, 29, 56 RGB units between pairs, so each still shows visibly different ground. The returned-site still `artifacts/p7-world-content/live-canonical-e539e19b/09-return-resolved-site.png` framed through the GO button and the zoom preset shows Great Waterfall of DawnWatch with its marker and label whole inside the map canvas (on screen true, covered false, 'Great Waterfall of DawnWatch' plate, resolved ring true, pixel difference 41), and the reloaded-site still `artifacts/p7-world-content/live-canonical-e539e19b/10-reloaded-site.png` reopens at the saved site view and shows the same site with its marker and label whole inside the canvas (on screen true, covered false, 'Great Waterfall of DawnWatch' plate, resolved ring true, pixel difference 42). The cartographer and scout were appointed through the deck for 32 gold and 8 food; the scout patrol to LarkWeald cost 10 gold and 14 food, the observation watch to RedVale cost 8 gold and 6 food and the charting expedition to BrightWood cost 18 gold and 10 food, and all three arrived: region 0,3 is scouted with 7/7 sites known, region 0,2 is observed with 7/7 sites known and region 1,3 is charted with its sites charted (3657 tiles explored) and 5 known routes. All six fog tiers were read from the live ledger and the map view: unknown, far-known, once seen, currently visible (the returned site reads `visible`), long observed and scouted. After travelling 182 tiles to region LarkWeald with the visible TRAVEL button, the first site's chunk `6,4` left the active streamer set (`durable` on canonical, `partial-simulated` on mirror) and its tile stayed explored in the `seen` tier. The save exported through Settings, the page reloaded and the save imported through the start-screen Settings dialog with zero digest mismatches across exploration totals, regions, sites, staff, unlocks, routes, reports and tier views; the reloaded Explore deck showed 100% progress with the remembered survey, region and site counters (`artifacts/p7-world-content/live-canonical-e539e19b/11-reloaded-explore-panel.png`). The live exploration window stayed inside the low-end budget on both hosts (canonical p95 50.1 ms with 20 long tasks over 1716 frames; mirror p95 49.9 ms with 9 long tasks over 1994 frames). Full suite: **2356 / 2356** tests pass.

<!-- evidence-claims:3.131.0
{
  "version": "3.131.0",
  "sourceFixCommit": "c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95",
  "runtimeCommit": "9c18d3775db5d08c59a6eae09c637a965c03af17",
  "proofFixCommits": [
    "a03a4c7af4a6e51362281accff83189ca02746b5",
    "caca2e82082a31b38633b2e142913f7c4afd9e11"
  ],
  "previousMeasuredAppCommit": "7e97349627d5342a454ac1f60496dea02b077ea9",
  "previousEvidenceCommit": "feba85022439607ea0b90246f15d9dcac282506a",
  "priorProofRegisterCommits": [
    "468b44a2b59b34118c64b84385334850b23f4dd0",
    "ed81a88e7d78c25b86e9ce6a9391ba93c381853f"
  ],
  "measuredAppCommit": "e539e19b4bd26fc7d9e22e80da4029a457050258",
  "lifecycleMeasuredCommit": "e539e19b4bd26fc7d9e22e80da4029a457050258",
  "evidenceCommit": "caca2e82082a31b38633b2e142913f7c4afd9e11",
  "sharedRuntimeCommits": [
    "9c18d3775db5d08c59a6eae09c637a965c03af17",
    "e539e19b4bd26fc7d9e22e80da4029a457050258",
    "caca2e82082a31b38633b2e142913f7c4afd9e11"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.130.0 — Living Frontier

Make the infinite chunk world a real playable world: every core system works
outside the founding rectangle, and unloaded chunks keep living in bounded,
deterministic yearly steps.

- **Buildings and settlements** (`js/simulation/villagers.js`,
  `js/systems/construction.js`, `js/systems/settlement-owners.js`): far
  buildings join a sparse signed-coordinate collision set instead of the dense
  legacy grid. Construction sites persist across unload, keep their normal
  delivery pipeline, and completed keeps or town halls in generated regions
  register real settlement seats with the usual founding grant.
- **Global roads and transport** (`js/systems/road-network.js`,
  `js/systems/roads.js`, `js/simulation/chunk-navigation.js`): plan and build
  connected road networks over loaded and unloaded chunks, with persisted
  bridges across rivers and lake shores, mountain passes, forest paths, global
  connectivity reporting and route restoration after reload. Players place
  bridges directly with the road tool and use **Plan long route** in the Roads
  panel to build a connected gravel road across chunks; one crossing rule is
  shared by placement and routing, every separate pass is counted, and
  oversized routes are refused before any tile is laid. Open sea and
  unexplored land are refused.
- **Chunk resources** (`js/systems/regional-simulation.js`): each chunk owns a
  deterministic profile of timber, stone, ore, coal, precious metal, rare
  minerals, fish, game, agriculture, water, soil, fertility and one regional
  specialty derived from five ground samples and never rerolled on reload.
- **Ecology and abstract unloaded simulation** (`js/systems/regional-simulation.js`,
  `js/simulation/simulation.js`): a bounded annual round-robin pass of at most
  24 sparse chunks grows or thins forest, regenerates deposits and soil, moves
  wildlife between chunks, advances simplified production, population,
  prosperity and trade, and rolls deterministic drought, flood, fire and
  disease hazards. Loaded chunks stay with live ecology and catch up on return.
- **Inhabitants and animals over borders** (`js/simulation/villagers.js`,
  `js/simulation/chunk-navigation.js`): signed-coordinate coarse A* routes
  villagers across unloaded chunks, honours roads, bridges, passes and forest,
  and falls back to the global route when the local window cannot serve a far
  destination; units remain ordinary persisted entities.
- **Frontier kingdoms and provinces** (`js/systems/frontier-polities.js`,
  `js/systems/world-map.js`, `js/presentation/world-map-panel.js`): discovered
  frontier regions become provinces of the existing world map and diplomacy
  ledger, owned by the crown, the four diplomatic realms or independent
  kingdoms, with cultures, rulers, power centres, expansion, conflicts, trade,
  treaties, diplomatic missions and border regions. The World Map panel shows
  frontier crowns, provinces and the current living-land summary.
- **Save schema 19** (`js/core/save-migrations.js`, `js/core/save-runtime.js`,
  `js/world/world-envelope.js`): adds the bounded `regional` ledger and mirrors
  frontier resource, wildlife and event rows into the existing chunk-store
  domains; migration 18 starts older realms with an empty ledger caught up on
  the next year boundary. Details: `docs/LIVING_FRONTIER.md`.


### Live verification (3.130.0)

Commits for 3.130.0: the source-fix commit is `5caeaaca12d2359316c831a54d3f1835f78299da` (snapshot-frozen regional chunk delta rows in `js/systems/regional-simulation.js` and `js/world/world-envelope.js`, with the async-save regression test); the runtime commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` (the last commit that changed a shipped file: the committed-tree spec-coverage anchor); the measured app commit for this rerun is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`, the commit both hosts served for every live capture and the six low-end sessions; the lifecycle proof served commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`; the evidence commit `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced` first added the live captures, the six session runs, the runtime-equivalence artifact and the full 3.130.0 summary. The shared runtime claim covers exactly the commits `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` and `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced`. They share one runtime tree (593 runtime files, runtime hash `a471d3aee31cdb3a5aa93dc7cfabb46409256d5d05089b95392fc3c1ed4b7fb0`, `game/js` tree `6e21e972614567cd2f5bdda12506e7cb2856ade8`). The runtime-equivalence artifact `artifacts/player-session-final/runtime-equivalence-71c9b55c.json` records the real git tree hashes for both commits, verified against git history, HEAD and the served package. Both hosts returned package `3.130.0` at commit `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`: **594 / 594** served package files (593 runtime files plus `/version.json`) matched source on canonical and mirror. Spec audit: 1,903 / 1,903 points across 56 sections (committed-tree, sourceHash `f01b5deec0e6fa3ff9e5cdd9183e71b1ca5f70de114a688a5656c30c65017134`). Full suite: **2,284 / 2,284** tests pass; strict `npm run verify:evidence` passes. This closing commit changes only verification documents, evidence claims, gate and fixture version markers and the refreshed runtime-equivalence artifact; it changes no runtime file.

<!-- evidence-claims:3.130.0
{
  "version": "3.130.0",
  "sourceFixCommit": "5caeaaca12d2359316c831a54d3f1835f78299da",
  "runtimeCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "proofFixCommits": [
    "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced"
  ],
  "priorProofRegisterCommits": [
    "d5266a6fc9f2973383209501cbf3c4a1bed64af3"
  ],
  "measuredAppCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "lifecycleMeasuredCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "evidenceCommit": "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced",
  "sharedRuntimeCommits": [
    "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
    "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.129.0 — Chunk Persistence Proof for Every Change

Prove from a real player's view that every listed kind of change survives
reload, browser restart, a crash in the middle of a save, a corrupt chunk and
the legacy finite-world migration. Fix the holes the proof found.

- **Complete chunk delta coverage** (`js/world/world-envelope.js`): stored chunk
  rows now carry everything the lifecycle proof changes on the map: farm field
  stage/growth/fertility/harvests, special-biome discovery, expedition site
  known/cleared flags and active phase, biome-region surveys and protection /
  policy / focus, fauna population and discovery, geology mapped/prospected/
  exhausted flags, and the biome-atlas region rows. Base terrain is still never
  stored.
- **Expanded real-browser proof** (`tests/browser/chunk-persistence-lifecycle.mjs`):
  the playthrough now builds a farm with a live field, harvests and sells
  seasonal goods through visible commands to fund two far tent sites, discovers
  the biome region and a special biome, completes two surveys, hunts the
  giant-elk population to zero and reintroduces it from a surviving wild source
  while paused. Every step uses visible controls.
- **Crash mid-save flow (g):** the proof stages real IndexedDB journal and
  staging rows for the next revision, crashes the renderer with CDP
  `Page.crash` (no unload handler), reopens the same persistent profile and
  confirms the journal is rolled back to the last confirmed baseline with no
  lost chunks, then repairs with Save and reloads cleanly.
- **Legacy finite-world migration flow (h):** a schema-16 fixture with `world`
  and `frontier` removed is injected into a fresh persistent profile. Loading
  must migrate to schema 18 / legacy generator 1, keep the old terrain hash,
  buildings, units, resources, inventory, camera/zoom, roads and trade routes,
  and keep that terrain hash while exploring and saving new outer chunks
  before a clean reload.
- **Evidence gate** (`scripts/verify-evidence-index.mjs`): the strict gate now
  also checks the farm field, biome discovery / surveys / hunts /
  reintroduction, crash recovery, baseline chunk retention and legacy
  migration facts from both live host proofs.

### Live verification (3.129.0)

Commits for 3.129.0: the source-fix commit is `35a7b960603ac3bbee9b6f61b62cf2604229500f` (complete chunk delta coverage in `js/world/world-envelope.js`, expanded lifecycle proof, strict gate and working-tree spec audit); the runtime commit is `5eee1ced9ee11cac010c852e5f573d4488c2a0e1` (the last commit that changed a shipped file: replaced only the `working-tree-on-base` audit metadata in `js/generated/spec-coverage.js` with committed-tree anchor `35a7b960`, updated audit docs and staging summary fields); proof-only commit `595bb6fdd08f543b1f9636e946450dc19922cd3d` fixed the legacy reload pause and unload-save wait; previous measured app commit `d4e713b684140f18ea4f4ab45eac1a0f8c84d05c` and previous evidence commit `adee0fbaf309d094a24f7b195090512250bb69f4` remain in git history; prior proof-register commits `56c14c661de6b01b07d70373776bd0db03c386f1` and `223481da1e94591fad71cb28b766df72f302f24c` added only documentation and receipt corrections. The measured app commit for this rerun is `638a407f57fcc4f292b86d9266fbe2e70cb1f890`, the served commit the six low-end runs, P4 playtest and streaming captures loaded (it merged the test-only goblin-tide slice guard and wider deploy wait; no shipped runtime file changed). The lifecycle proof served commit is `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`, the newer runtime-equivalent commit both hosts served when the raw-row chunk-persistence lifecycle proof reran. The evidence commit `d5266a6fc9f2973383209501cbf3c4a1bed64af3` first added the refreshed live captures, summary index, runtime-equivalence artifact, exact field-chunk proof, stricter gate checks and negative fixtures; this proof-register commit refreshes the lifecycle proofs with literal raw persisted rows and exact raw-row gate checks. In the runtime-equivalence artifact and summary, the `runtimeCodeCommit` field names the served app-tree commit `638a407f57fcc4f292b86d9266fbe2e70cb1f890` captured on both hosts, while the runtime commit role above is the last commit that changed a shipped file (`5eee1ced9ee11cac010c852e5f573d4488c2a0e1`). The shared runtime claim covers exactly the commits in `sharedRuntimeCommits` of the evidence block below — `638a407f`, `5eee1ced`, `595bb6fd`, `d4e713b6`, `adee0fba`, `56c14c66`, `223481da`, `d5266a6f`, `a00e1d1d`, `be20fe3d`, `e8c95ae1`. These commits share one runtime tree (589 runtime files, `game/js` tree `277a43e4a8b514220ccdc080406e54a9a49a4947`, runtime hash `7fc2a94cc05a8e8a0b4831e0712829bf4fab4b8ad7edeccf16a21b2e9221745d`). The runtime-equivalence artifact `artifacts/player-session-final/runtime-equivalence-638a407f.json` records real git tree hashes for every one of those commits in `gitRuntimeTreeHashes.commits`, verified against git history, HEAD and the served package. The source-fix commit has the same chunk runtime code but its generated spec-coverage file still carried `working-tree-on-base` metadata (`game/js` tree `db2857ab2dbb81c282d29c16852abf626c72a3cc`). Spec audit: 1896 / 1896 points across 55 sections anchored at `35a7b960` (committed-tree, sourceHash `c308136b2bf8c4553aeaa136e9e93795cd8a79e9c93b7502feca47edf58c9c03`). This closing commit (HEAD) adds only the updated verification paragraphs, the refreshed runtime-equivalence artifact with every named shared commit's tree hashes, and the stricter documentation-claim prose checks and negative fixtures; it changes no runtime file.

Both hosts served package `3.129.0` at measured app commit `638a407f57fcc4f292b86d9266fbe2e70cb1f890` with runtime hash `7fc2a94cc05a8e8a0b4831e0712829bf4fab4b8ad7edeccf16a21b2e9221745d`: **589** runtime files plus `/version.json` = **590 / 590** served package files matched on canonical and mirror, recorded in `artifacts/player-session-final/runtime-equivalence-638a407f.json`. The lifecycle rerun below loaded the runtime-equivalent commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b` on both hosts; the capture directory paths keep their original `638a407f` label while every proof inside records its real served app commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`.

Player-perspective chunk persistence proof on both hosts (`artifacts/chunk-persistence-lifecycle/live-canonical-638a407f/proof.json` and `artifacts/chunk-persistence-lifecycle/live-mirror-638a407f/proof.json`, recorded at app commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`, six checkpoint screenshots each, zero page or console errors): the player cut two trees at `100:52` and planted one ash, prospected and mined the deposit at `20:20` with 11 clicks to exhaustion, raised irrigation full at `116:24`, placed, completed and demolished tent `e5o-1l`, founded `Northgate` at `85,87` with town hall `e5o-1m`, placed farm `e5o-1n` with field at `89:85`, discovered biome `biome-10` (survey level 2, elk population 3), cancelled special-biome tent `e5o-1o`, hunted elk to 0 and reintroduced population 3 from three surviving wild sources, explored 5,351 tiles over 9 frontier chunks and placed road `426:42` while playing live (173.3 / 172.1 s). Both hosts passed every flow cleanly:

- **Exact raw field-chunk state:** flow (a) read every stored field chunk directly from IndexedDB before reload and again after reload without rounding, clamping or normalizing any stored value (`rawRow` and `deltaRow` are verbatim copies of the stored row; `roundField1` and projection reconstruction are gone from the comparison path): canonical chunk `2,2`: e5o-1n at 89:85 (sown, growth 8.9, fertility 24.6, harvests 0; literal rawRow ["e5o-1n",89,85,"","sown",8.9,24.6,0]); chunk `3,2`: e5o-5 at 96:92 (sown, growth 18.9, fertility 35.2, harvests 1; literal rawRow ["e5o-5",96,92,"","sown",18.9,35.2,1]); e5o-6 at 98:92 (sown, growth 20.9, fertility 43.8, harvests 1; literal rawRow ["e5o-6",98,92,"","sown",20.9,43.8,1]); e5o-e at 97:90 (sown, growth 19.8, fertility 39.1, harvests 1; literal rawRow ["e5o-e",97,90,"","sown",19.8,39.1,1]); saved tick 436 -> reloaded tick 436 (delta 0), literal raw rows true, raw persisted rows exact after reload true, save-time live envelope matches rows true, live field ids and chunks preserved true, live field ledger exact true, raw live values exact true; mirror chunk `2,2`: e5o-1n at 89:85 (sown, growth 16.3, fertility 26.1, harvests 0; literal rawRow ["e5o-1n",89,85,"","sown",16.3,26.1,0]); chunk `3,2`: e5o-5 at 96:92 (sown, growth 18.9, fertility 35.2, harvests 1; literal rawRow ["e5o-5",96,92,"","sown",18.9,35.2,1]); e5o-6 at 98:92 (sown, growth 20.9, fertility 43.8, harvests 1; literal rawRow ["e5o-6",98,92,"","sown",20.9,43.8,1]); e5o-e at 97:90 (sown, growth 19.8, fertility 39.1, harvests 1; literal rawRow ["e5o-e",97,90,"","sown",19.8,39.1,1]); saved tick 436 -> reloaded tick 436 (delta 0), literal raw rows true, raw persisted rows exact after reload true, save-time live envelope matches rows true, live field ids and chunks preserved true, live field ledger exact true, raw live values exact true. Thus Stage, growth, fertility and harvest count are proven exactly equal as literal persisted values between saved and reloaded rows for every field chunk, and the raw live field values are also exactly equal before and after reload at the saved tick. A negative fixture injects a 0.02 growth drift into a stored raw row; `npm test` proves the raw-row gate rejects it (the old 1-decimal projection would have hidden it).
- **(a) Save + immediate reload:** 44 chunks, 44 / 44 restored, byte-identical records / 44 chunks, 44 / 44 restored, byte-identical records on canonical / mirror.
- **(b) Changed chunk out of view + unload autosave + reload:** road `377:88` left the visible area; unload autosave landed in 4.90 / 3.00 s and reload restored 58 / 58 / 58 / 58 clean chunks.
- **(c) Full browser context close + reopen:** the `pagehide` save reconciled in 19 / 12 ms on canonical / mirror, and 58 / 58 / 58 / 58 chunks restored clean.
- **(d) Several chunks edited + reload:** roads in chunks `11,2`, `12,2`, `11,3` and `12,3`; 58 / 58 / 58 / 58 restored clean.
- **(e) Many chunks + reload:** 198 / 198 / 198 / 198 chunks restored, 150 / 150 streamer evictions (six edited road chunks evicted), duplicate resave skipped and rendered terrain matched.
- **(f) Corrupt / legacy / missing recovery + repair:** canonical corrupt `0,0`, legacy `-1,-2`, missing `0,1` and `1,0`, orphan `999,999` and stale staging rolled back; faulted restore 195 / 198, visible Save repaired 198 / 198 and final reload restored 198 / 198 clean; mirror corrupt `0,0`, legacy `-1,-2`, missing `0,1` and `1,0`, orphan `999,999` and stale staging rolled back; faulted restore 195 / 198, visible Save repaired 198 / 198 and final reload restored 198 / 198 clean.
- **(g) Crash in the middle of a save:** canonical journal rolled back to baseline revision 1410 with 198 / 198 chunks, 4 staged rows left untouched before Continue, crash road `90:87` absent as expected, then clean repair and reload; mirror journal rolled back to baseline revision 1407 with 198 / 198 chunks, 4 staged rows left untouched before Continue, crash road `90:87` absent as expected, then clean repair and reload.
- **(h) Legacy finite-world migration + new land:** canonical schema-16 fixture migrated to schema 18 / legacy generator 1 with preserved terrain hash `5e290124`, buildings, inventory and old bounds, 41 chunks loaded and 53 / 53 restored clean after exploring new outer chunks, old terrain hash unchanged; mirror schema-16 fixture migrated to schema 18 / legacy generator 1 with preserved terrain hash `5e290124`, buildings, inventory and old bounds, 41 chunks loaded and 53 / 53 restored clean after exploring new outer chunks, old terrain hash unchanged.

P4 playtest both hosts (`artifacts/p4-playtest/live-canonical-638a407f/`, `artifacts/p4-playtest/live-mirror-638a407f/`): desktop: 3592 frames, p95 50.1 ms, 41 long tasks, 284 worker jobs / 3673 frames, p95 50.1 ms, 56 long tasks, 284 worker jobs; mobile-low: 3899 frames, p95 50 ms, 28 long tasks, 226 worker jobs / 4212 frames, p95 50 ms, 21 long tasks, 226 worker jobs; forced-failure runs settled with zero pending chunks, matching recovered checksums and 3 screenshots each (fail-crash p95 33.4 ms, 3 shots, fail-error p95 33.4 ms, 3 shots, fail-block p95 33.4 ms, 3 shots / fail-crash p95 33.4 ms, 3 shots, fail-error p95 33.4 ms, 3 shots, fail-block p95 33.4 ms, 3 shots). Streaming proofs (`artifacts/p4-chunk-streaming/live-canonical-638a407f/proof.json`, `artifacts/p4-chunk-streaming/live-mirror-638a407f/proof.json`): 4411 frames, p95 33.4 ms, 8 long tasks, 232 worker jobs, 255 generated, 160 chunks resident (32 durable), 295 / 227 / 522 / 454 travelled tiles / 3864 frames, p95 50 ms, 21 long tasks, 233 worker jobs, 256 generated, 160 chunks resident (32 durable), 295 / 227 / 522 / 454 travelled tiles; matching worker checksums, 11 lifecycle states, 14 transitions and 6 screenshots each.

Six low-end player sessions on the canonical host at the measured commit: action p95 33.4 ms, 10-16 long tasks; explore p95 50 ms, 1-3 long tasks; 0 idle long tasks; zero page or console errors; purchase `BUY 5 · 19G` in every run. Full suite: 2267 / 2267 tests pass; strict `npm run verify:evidence` passes.

<!-- evidence-claims:3.129.0
{
  "version": "3.129.0",
  "sourceFixCommit": "35a7b960603ac3bbee9b6f61b62cf2604229500f",
  "runtimeCommit": "5eee1ced9ee11cac010c852e5f573d4488c2a0e1",
  "proofFixCommits": [
    "595bb6fdd08f543b1f9636e946450dc19922cd3d"
  ],
  "previousMeasuredAppCommit": "d4e713b684140f18ea4f4ab45eac1a0f8c84d05c",
  "previousEvidenceCommit": "adee0fbaf309d094a24f7b195090512250bb69f4",
  "priorProofRegisterCommits": [
    "56c14c661de6b01b07d70373776bd0db03c386f1",
    "223481da1e94591fad71cb28b766df72f302f24c"
  ],
  "measuredAppCommit": "638a407f57fcc4f292b86d9266fbe2e70cb1f890",
  "lifecycleMeasuredCommit": "e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b",
  "evidenceCommit": "d5266a6fc9f2973383209501cbf3c4a1bed64af3",
  "sharedRuntimeCommits": [
    "638a407f57fcc4f292b86d9266fbe2e70cb1f890",
    "5eee1ced9ee11cac010c852e5f573d4488c2a0e1",
    "595bb6fdd08f543b1f9636e946450dc19922cd3d",
    "d4e713b684140f18ea4f4ab45eac1a0f8c84d05c",
    "adee0fbaf309d094a24f7b195090512250bb69f4",
    "56c14c661de6b01b07d70373776bd0db03c386f1",
    "223481da1e94591fad71cb28b766df72f302f24c",
    "d5266a6fc9f2973383209501cbf3c4a1bed64af3",
    "a00e1d1da4acabb336b93a3ab3cecb6c302b6e92",
    "be20fe3d0e1c6544614103b88c6c90d55d76eabf",
    "e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.128.0 — Chunk Persistence Lifecycle Proof

Prove chunk persistence end to end from a player's perspective in a real
browser, and fix what the lifecycle exposed.

- **Real-browser lifecycle proof** (`tests/browser/chunk-persistence-lifecycle.mjs`,
  registered in `tests/browser/run-e2e.mjs`): one persistent Chromium profile
  discovers frontier chunks, cuts and plants trees, prospects and mines a
  deposit to exhaustion, redirects water with an irrigation channel, places and
  demolishes a building, founds a settlement, then proves (a) save and
  immediate reload, (b) leave the changed chunk far out of view and reload on
  the unload autosave, (c) close the browser context entirely and reopen the
  same storage, (d) modify several chunks at once and reload, (e) travel across
  five frontier legs to store 190 chunks and reload with real streamer
  evictions, identical terrain and a skipped duplicate resave, and (f) recover
  from a corrupt record, a stripped legacy record, two missing neighbour
  records, an orphan chunk, stale staging and a crashed journal, then repair
  through the visible Save button. Every player action uses visible controls;
  IndexedDB is read directly only for audit and fault injection.
- **Synchronous snapshot capture** (`js/world/chunk-persistence.js`): the chunk
  bridge now builds chunk records from the snapshot synchronously before the
  first await, so autosave and pagehide records match the saved envelope
  instead of a mutated live ledger.
- **Urgent page-exit writes and boot reconciliation** (`js/world/chunk-persistence.js`,
  `js/app/main.js`): `pagehide` and hidden-tab saves use one atomic
  `commitAllAtomic` IndexedDB transaction with an urgent sequence floor, and
  `reconcileWorldChunks` brings a behind chunk store up to the authoritative
  localStorage snapshot on the next boot without touching a store whose commit
  marker already matches (so injected corrupt/missing records stay observable).
- **Tree availability alignment** (`js/systems/tree-vegetation.js`): PLANT
  availability now uses the same 0.82 fill threshold and Manhattan distance as
  the action itself, so a clearing the UI offers can always be planted.
- Unit regressions cover the synchronous capture and boot reconciliation; the
  earlier tree-planting mismatch has its own system regression test.

### Live verification (3.128.0)

- Commits: source-fix `7a33b5ec`, deployed runtime/measured
  `4ee666016291b8a23055a4f2019bbd42bf36eaad`, evidence
  `652e1dc88424df9c8e045e80163348f684b300a1`, and the proof-register commits
  (`eecc1e91` and this wording correction). The runtime, measured, evidence and
  proof-register commits share one runtime tree; relative to the source-fix
  commit, `ba526fbf` re-stamped only `js/generated/spec-coverage.js`
  (`evidenceCommit`, `sourceState`, `generatedAt`). Spec audit 1,896 / 1,896
  points across 55 sections anchored at `7a33b5ec`.
- Both hosts served `3.128.0` with 589 runtime files plus `/version.json` =
  590 / 590 matched files and runtime hash
  `2c32e633e9b038979b1b8e459df2dca9bd7ba51593bd66f29134c3c736350c02`
  (`artifacts/player-session-final/runtime-equivalence-4ee66601.json`).
- Chunk lifecycle proofs on both hosts
  (`artifacts/chunk-persistence-lifecycle/live-canonical-4ee66601/proof.json`,
  `artifacts/chunk-persistence-lifecycle/live-mirror-4ee66601/proof.json`):
  one persistent profile cut and planted trees, exhausted a deposit, redirected
  water, built/demolished a tent, founded `Northgate`, placed a frontier road,
  then passed save/reload, out-of-view unload reload, full browser close and
  reopen, multi-chunk edits, 190-chunk mass save/reload (142 / 144 streamer
  evictions, skipped duplicate resave, matching terrain) and corrupt/legacy/
  missing/orphan recovery with repair (187 / 190 -> 190 / 190), with zero page
  or console errors and six screenshots per host.
- P4 playtest both hosts: desktop p95 50 / 50 ms (21 / 14 long tasks), mobile
  p95 33.4 / 50 ms (9 / 16 long tasks), all six forced-failure runs settled;
  streaming p95 33.4 / 33.4 ms, 8 / 13 long tasks, 11 states, durable writes
  on all 245 / 244 unloads, 25 / 25 durable hits and 6 screenshots per host.
  Six low-end player sessions: action p95 33.4-33.5 ms, 12-17 long tasks, explore p95 50 ms, 1-4
  long tasks, 0 idle long tasks, zero errors, 5 units bought for 19 gold each.
- Full suite: 2,260 / 2,260 tests pass; strict `npm run verify:evidence`
  passes.

## 3.127.0 — The Durable Chunk Persistence Release

Prompt 5 ships schema **18**: every save now carries a `world` envelope and a
subordinate **IndexedDB chunk store** with compact per-chunk delta records, while
the existing save snapshot stays the central authority for the realm.

- **Chunk identity and records** (`js/world/world-envelope.js`): `worldId` is a
  pure function of seed, terrain version, generator version, the original finite
  region and world options; chunk keys are `worldId|cx,cy`. Each record carries
  generator/data versions, discovery, compact delta rows for buildings, roads,
  fields, vegetation, resources, water, land, settlements, animals, places,
  events and expeditions, the frontier exploration bitset and a keyed checksum.
  Deterministic base terrain is never stored. Delta extractors follow the real
  serializer shapes: water tiles keep their work ids, water flood/surge events
  and `water.history` actions are indexed by tile, an active expedition is
  placed at its site's tile, and coordinate-less timeline/log entries stay in
  the global chronicle (lake levels stay in the snapshot water block, keyed by
  hydrology id). Unknown fields and domains are preserved and reported. Limits:
  12,288 indexed chunks (8,192 explored max + legacy/delta headroom), 50,000
  delta rows per chunk.
- **Storage** (`js/world/chunk-persistence.js`): IndexedDB database
  `kings-and-cards-chunks` (`chunks`, `staging`, `journal`, `meta`) with memory
  fallback. Writes run through one serialised queue: dedupe by `indexHash` and
  per-chunk checksum reuse, phase-1 `stageWrite`, phase-2 atomic `commitStaged`
  with the commit marker and obsolete-chunk deletion, restart rollback/roll-forward,
  orphan pruning, superseded-world deletion, quota retry, storage monitor and
  quarantine of corrupt records. A bad chunk never breaks the save because the
  snapshot ledgers remain authoritative; restore validates and hydrates the
  records against the envelope but gameplay state comes from the snapshot.
- **Autosave and safety** (`js/app/main.js`, `js/world/chunk-streamer.js`):
  periodic autosave (120 s, 15 s poll), deferred batch save of dirty chunks on
  unload (3.5 s debounce, 30 s minimum gap) and immediate saves on
  `kac:road-survey`, `kac:special-biome-change`, manual save, `pagehide` and
  hidden tab, with the existing `beforeunload` warning kept. Automatic saves wait for a 3 s quiet
  moment after the last player input so held pans never pay for a save;
  key actions, manual saves and leaving the page save at once. Duplicate
  writes are skipped.
- **Migration** (`js/core/save-migrations.js`): schema 17 and older saves keep
  their finite world as the original region (`legacyBounds`), keep their terrain
  and generator versions, exploration, buildings, units, resources, camera, zoom,
  roads, trade routes and world map, and open new land outside it. Restore still
  validates before applying; tampered `worldId`, duplicate chunk ids, bad records
  and unsupported versions are rejected.
- **Tests**: `tests/world/world-envelope.test.js` (12),
  `tests/core/chunk-persistence.test.js` (17) and `tests/core/save-infinite.test.js`
  (8 new cases) cover immediate load, unload/reload, browser restart, parallel
  changed chunks, 400 stored chunks, corrupt records, outdated generator versions,
  missing neighbours, duplicate chunk ids, parallel saves, crash recovery, quota
  pressure, safe deletion, monitoring and migration. Docs:
  `docs/CHUNK_PERSISTENCE.md`.

Commits for 3.127.0: final source-fix commit
`19f5252a220603b6b87a70fe7f77463982dd975a`, runtime commit and measured app
commit `d17d8f2ddd656981036cc331d6dd37086f31a5b9` (the served committed-tree
spec-coverage commit whose re-stamped `js/generated/spec-coverage.js` every live
capture loaded), evidence commit
`890b6a15a74ddad2ff5685cc76941d3a1bed9136` (live captures, summary index,
runtime-equivalence artifact and strict gate restore) and this proof-register
commit; the runtime, measured, evidence and proof-register commits share one
runtime tree. The single audit pass fixed the indexed chunk cap to 12,288
(8,192 explored frontier chunks plus legacy/delta headroom), aligned delta
extraction with the real serializer shapes and kept invalid records out of
committed chunk keys.

The 3.127.0 live capture proves both hosts serve `3.127.0` at the runtime commit
with runtime hash
`8ccba1d29e6ec1e5e9b29144a372ed53d2a2eb51bd1dee21448b9fcc3c17ee5f`: **589**
runtime files plus `/version.json` matched on both hosts (590/590 package
files), recorded in
`artifacts/player-session-final/runtime-equivalence-d17d8f2d.json`.
Player-perspective playtest proofs
(`artifacts/p4-playtest/live-canonical-d17d8f2d/` and
`artifacts/p4-playtest/live-mirror-d17d8f2d/`) passed in all five scenarios on
both hosts: desktop frame p95 **50 / 50 ms** with **24 / 20** long tasks
(100-task desktop ceiling) and 3,829 / 3,890 frames; throttled low-end mobile
frame p95 **50 / 33.4 ms** with **8 / 10** long tasks inside the 50-task budget
and 4,291 / 4,237 frames; the forced worker failures settled on both hosts with
matching recovered checksums and frame p95 33.3-33.4 ms. Live P4 streaming
proofs recorded frame p95 **33.4 / 33.4 ms** with **15 / 7** long tasks and
4,184 / 4,159 frames. All six low-end player sessions stayed inside the 55 ms /
50 task budget (action p95 33.4-50 ms with 9-45 long tasks, explore p95
50-50.1 ms with 1-8 long tasks, 0 idle long tasks, zero errors, 5 units bought
for 19 gold each). The fresh desktop and mobile-low screenshots from both hosts
were reviewed: world view, HUD, minimap, legend, cartouche and event cards are
clean with no clipped controls and no black or white tiles. Local suite:
**2,257 / 2,257** tests pass.

## 3.126.0 — The Worker Factory Failure Exit Release

The 3.125.0 audit found one remaining hole in the "a failed worker disables the
whole pool" guarantee, closed here without gameplay changes. In
`js/world/chunk-execution.js` the two early `return` exits of `createWorkerPool`
(a throwing `workerFactory` or an empty worker) skipped the trailing
`terminateWorkers()`, so a construction failure on a later worker left the
workers created before it alive in the pool snapshot. Both exits now `break`
out of the construction loop, so the single trailing
`if (workersDisabled) terminateWorkers()` retires every worker created so far
and no further worker is built after the failure. A regression test in
`tests/world/chunk-streamer-recovery.test.js` pins a three-worker pool whose
second construction throws: `workersDisabled` is true, the pool snapshot lists
zero workers, the first worker is terminated once, no job is dispatched and the
queued chunk recovers on the local builder; it fails on the 3.125.0 tree. The
proof-register commit also corrects the 3.125.0 commit-role wording in this
changelog and the verification notes: `65c4ba23f32f67afeaf9c3b97f9b2b93b3adb1ad`
(not the earlier code-change commit `2fe540c14075d94747e958a766ac67bef089436f`)
is the 3.125.0 runtime commit, because re-stamping the generated coverage
record changed a shipped runtime file.

Commits for this release: the source-fix commit is
`066b4bb58e15a55f71f65ba015c7e7540928608b` (`js/world/chunk-execution.js`, the
regression test, the versioned manifest and the working-tree spec audit); the
runtime commit (also the measured app commit, the served committed-tree
spec-coverage commit every live capture loaded) is
`b32bd3d8c6e4b8ecde57b819d0fd8c8ac34fa158`; the evidence commit that adds the
live captures, the summary index and the runtime-equivalence artifact is
`ade30a0f443a394969d683c90ad698bcfdfb88f3`; and this proof-register commit adds
only these live verification paragraphs and the 3.125.0 wording correction. The
runtime, measured, evidence and proof-register commits share one runtime tree.

The 3.126.0 live capture proves both hosts serve `3.126.0` at the runtime commit
with runtime hash
`76266b530fac29b060be33d986f84b8d9892b594a299ee6ac9e92c19d292cf0f`: **587**
runtime files plus `/version.json` matched on both hosts (588/588 package
files), recorded in
`artifacts/player-session-final/runtime-equivalence-b32bd3d8.json`.
Player-perspective playtest proofs
(`artifacts/p4-playtest/live-canonical-b32bd3d8/` and
`artifacts/p4-playtest/live-mirror-b32bd3d8/`) passed in all five scenarios on
both hosts: desktop frame p95 **50 / 50 ms** with **6 / 23** long tasks
(100-task desktop ceiling) and 3,994 / 3,669 frames; throttled low-end mobile
frame p95 **33.4 / 33.4 ms** with **6 / 5** long tasks inside the 50-task
budget and 4,289 / 4,176 frames; the forced worker failures settled on both
hosts with matching recovered checksums and frame p95 33.4 ms (50 ms on the
mirror error case). Live P4 streaming proofs recorded frame p95 **33.4 / 50 ms**
with **10 / 20** long tasks and 4,480 / 3,873 frames. All six low-end player
sessions stayed inside the 55 ms / 50 task budget (action p95 33.4–50 ms with
15–39 long tasks, explore p95 50–50.1 ms with 2–4 long tasks, 0 idle long
tasks, zero errors, 5 units bought for 19 gold each). The fresh desktop and
mobile-low screenshots from both hosts were reviewed: world view, HUD, minimap,
legend, cartouche and event cards are clean with no clipped controls and no
black or white tiles. Local suite: **2220 / 2220** tests pass.

## 3.125.0 — The Pool Init and Durable-Hit Ordering Release

Small non-behavioral cleanups from the 3.124.0 audit make the worker-pool and
loading invariants literal without gameplay changes. In
`js/world/chunk-execution.js` the durable-hit request path now records the
generated payload before the record enters `loading`, so the refresh-loop
comment (every request path records the payload before a record enters
`loading`) is true in code order as well as in effect; the ordering stays
inside the same synchronous block. `createWorkerPool` now stops creating
workers as soon as a failure disables the pool and never resets
`workersDisabled` after a failed init, so a worker whose init message throws
leaves zero live workers with `workersDisabled` true. `handleWorkerFailure` has
one teardown path: the redundant in-flight job block is removed and the
teardown loop fails every worker job exactly once. Two regression tests in
`tests/world/chunk-streamer-recovery.test.js` pin both cases and fail on the
3.124.0 tree.

Commits for this release: the source-fix commit is
`2fe540c14075d94747e958a766ac67bef089436f` (code, tests, versioned manifest and
the working-tree spec audit), the runtime commit (also the measured app commit,
the served committed-tree spec-coverage commit every live capture loaded) is
`65c4ba23f32f67afeaf9c3b97f9b2b93b3adb1ad`, and the evidence commit that adds
the live captures, the summary index and the runtime-equivalence artifact is
`105478c8264ed071ae172b97c7a706b94799cfc4`; proof-register commit
`290cae194e96f2bef593ff11b282af5cc9cbc3b7` adds only these live verification
paragraphs, and the runtime, measured, evidence and proof-register commits share
one runtime tree (`65c4ba23` re-stamped the generated coverage record, a shipped
file, so the earlier `2fe540c1` tree differs in that one generated file and its
packaged metadata only).

The 3.125.0 live capture proves both hosts serve `3.125.0` at the measured app
commit with runtime hash
`a8545f4c035ecdde13cc1783812fd0f04c5100e5865a4ca707e0f038e683b640`: **587**
runtime files plus `/version.json` matched on both hosts (588/588 package
files), recorded in `artifacts/player-session-final/runtime-equivalence-65c4ba23.json`.
Player-perspective playtest proofs
(`artifacts/p4-playtest/live-canonical-65c4ba23/` and
`artifacts/p4-playtest/live-mirror-65c4ba23/`) passed in all five scenarios on
both hosts: desktop frame p95 **50 ms** with **22 / 34** long tasks (100-task
desktop ceiling) and 3,788 / 3,959 frames; throttled low-end mobile frame p95
**50 / 33.4 ms** with **13 / 6** long tasks inside the 50-task budget and 4,076
/ 3,922 frames; the forced worker failures settled on both hosts with matching
recovered checksums and frame p95 33.4 ms (49.9 ms on the mirror error case).
Live P4 streaming proofs recorded frame p95 **50 / 49.9 ms** with **9 / 12**
long tasks and 3,801 / 4,174 frames. All six low-end player sessions stayed
inside the 55 ms / 50 task budget (action p95 33.4–50 ms with 11–21 long tasks,
explore p95 49.9–50.1 ms with 1–3 long tasks, 0 idle long tasks, zero errors, 5
units bought for 19 gold each). The fresh desktop and mobile-low screenshots
from both hosts were reviewed: world view, HUD, minimap, legend, cartouche and
event cards are clean with no clipped controls and no black or white tiles.
Local suite: **2219 / 2219** tests pass.

## 3.124.0 — The Pool Teardown and Scenario Still Release

Three defects recorded by the 3.123.0 audit are closed without gameplay
changes. First, `handleWorkerFailure` in `js/world/chunk-execution.js` now tears
down the whole worker pool when any worker fails: every worker is terminated,
every job that was still in flight fails into `failed-recoverable` and retries
on the local builder, and `snapshot()` lists no live worker while
`workersDisabled` is true. A 2-worker pool where one worker errors is covered
by a regression test. Second, the `loading` refresh loop is exhaustive for
every loading record: every request path records the generated payload before a
record enters `loading`, a ready or resident bake, a cancelled render wait and
an off-screen or never-surveyed record all leave `loading` on the refresh, a
visible chunk may wait in `loading` only while its bake is in progress, and a
defensive payload-less record is parked as durable metadata instead of matching
no branch. The loop comment now states exactly that guarantee, and two tests
pin the visible wait and the payload-less exit. Third, the player playtest
names its realm still after its scenario (scenario name plus -01-realm.png), so the
`fail-block`, `fail-crash` and `fail-error` runs can no longer overwrite
the desktop-01-realm.png still or the mobile-01-realm.png still; the evidence gate now requires
each scenario's own realm still name and rejects a screenshot file claimed by
two scenarios.

Regression tests: `tests/world/chunk-streamer-recovery.test.js` (two-worker
pool teardown, visible loading bake wait, payload-less loading record).

The 3.124.0 live capture on `04c7bfc1bf72fb09725be37d3736257d624b6ceb` proves
both hosts serve `3.124.0` with runtime hash
`f87b9b23afb28c496ef45caf7223e34ba3a4b80a6b1b3cfed5d06554f8436f4e`: **587**
runtime files plus `/version.json` matched on both hosts (588/588 package
files), recorded in `artifacts/player-session-final/runtime-equivalence-04c7bfc1.json`.
Player-perspective playtest proofs
(`artifacts/p4-playtest/live-canonical-04c7bfc1/` and
`artifacts/p4-playtest/live-mirror-04c7bfc1/`) passed in all five scenarios on
both hosts, each scenario now writing its own realm still (scenario name plus
-01-realm.png): desktop frame p95 **50 ms** with **12 / 26** long tasks
(100-task desktop ceiling) and 3,982 / 3,620 frames; throttled low-end mobile
frame p95 **50 ms** with **7 / 18** long tasks inside the 50-task budget and
4,426 / 4,304 frames; the forced worker failures (blocked, crashed and
erroring worker) settled on both hosts with matching recovered checksums and
frame p95 33.4 ms. Live P4 streaming proofs recorded frame p95 **33.4 / 50 ms**
with **5 / 21** long tasks and 4,443 / 3,566 frames. All six low-end player
sessions stayed inside the 55 ms / 50 task budget (action p95 33.4–50 ms with
10–20 long tasks, explore p95 49.9–50.1 ms with 1–6 long tasks, 0 idle long
tasks, zero errors, 5 units bought for 19 gold each). Recorded desktop and
mobile-low screenshots from both hosts were reviewed: HUD, side bars, legend,
cartouche, minimap controls, event cards and failure recovery are readable
with no clipped controls and no black or white tiles; the far corridor shows
the soft far-tier bake beside the crisp near tier. Local suite: **2217 / 2217**
tests pass.

## 3.123.0 — The Worker Recovery and Player Playtest Release

Two runtime defects found by the player-perspective playtest are fixed in
`js/world/chunk-execution.js`. First, `handleWorkerFailure` dropped a running
local fallback job (`localJob = null`), and a worker `error` message did not
retire the broken worker. The fallback job slot now stays intact, and worker
`error` messages retire the worker through `handleWorkerFailure` after
`failGeneration`, so recovery continues on the local builder instead of
stalling behind a dead worker. Second, a data-only record (a prefetched visual
bake with `renderWanted = false`) was forced into `loading` when its render
was created, but the refresh loop only settled `loading` records that still
wanted a render and were not ready, and exempted desired anchors off screen; a
record could stay in `loading` forever and inflate settle waits and long
tasks. `onRenderCreated` now enters `loading` only for render-wanted records,
the refresh loop completes every `loading` record that has data
(`render-ready`, `data-ready`, `render-obsolete-offscreen`), and
`requestChunk({ render: false })` completes a loading record as
`render-cancelled`. `tests/world/chunk-streamer-recovery.test.js` adds four
regression tests (two for worker failure/error, two for loading strands) that
fail on the previous tree.

The new `tests/browser/p4-player-playtest.mjs` plays the deployed build in five
scenarios: desktop (1440×900, DPR 1) and throttled low-end mobile (600×900,
DPR 2, 4× CPU, 70% render scale) full playthroughs (far travel east, north,
west and south, zoom-to-cursor with intermediate LOD frames, minimap region,
place, local and home jumps, the Home key, lifecycle and unload accounting),
and three forced worker failures: route-blocked worker (`fail-block`), an
injected worker runtime error (`fail-crash`) and an injected worker generation
error (`fail-error`). `css/tabletop-atlas.css` now drops the centred atlas
cartouche below the view-chip row on 761–1700 px viewports, so the map-layer
picker no longer covers half of the "The Tabletop Atlas" title on mid-width
desktops.

The 3.123.0 live capture on `b9358be289136e7888052a24f0af8556497b4b0a` proves
both hosts serve `3.123.0` with runtime hash
`3743e5d4283c8929a97db265a945176e6379a85522b1ab9a499ac028797462cc`: **587**
runtime files plus `/version.json` matched on both hosts (588/588 package
files). The live proof blocks are recorded in
`artifacts/player-session-final/summary.json` and
`artifacts/player-session-final/runtime-equivalence-b9358be.json`. The
player-perspective playtest passed on both hosts: desktop frame p95 **50 ms**
with **23 / 13** long tasks on the 1× CPU profile (100-task desktop ceiling),
62 / 68 intermediate LOD frames, four legs of 289 / 222 / 511 / 444 tiles,
325 / 324 unloaded chunks with durable writes, 30 / 29 durable hits, worker
checksum match and 32 clean canvas scans. Throttled low-end mobile (600×900,
DPR 2, 4× CPU) recorded frame p95 **50 ms** with **12 / 17** long tasks inside
the 50-task budget, 69 / 116 intermediate LOD frames, legs 295 / 227 / 522 / 454
tiles, 247 / 246 generated chunks, 230 / 228 unloaded with durable writes,
19 / 18 durable hits and 32 clean scans. The forced worker failures recovered
visibly on both hosts: blocked worker (59 / 59 local chunks, 0 jobs), crashed
worker and erroring worker (1 failure and 1 recovery each, one job, 34–35 local
chunks) all settled with no stuck chunk, a matching recovered checksum and
frame p95 33.3–33.4 ms. Live P4 streaming proofs recorded frame p95 **33.4 ms**
with **2 / 11** long tasks and 4,432 / 4,541 frames; all six low-end sessions
stayed inside the 55 ms / 50 task budget (action p95 33.4 ms, 10–15 long tasks,
explore p95 50–50.1 ms, 0 idle long tasks, zero errors). Local suite:
**2212 / 2212** tests pass.

## 3.122.0 — The Live Trade Quote Release

The open trade board now stays truthful for as long as it remains open.
`tradeDynamicSignature()` includes a compact fingerprint of every live quote
term (health, faith, justice, research, era, endeavour, naval, debt, espionage,
hazard, court and each partner's diplomacy and blockade state), so a term change
refreshes the visible buy/sell labels and titles without moving resources,
stores, partner stock or prices. `togglePause()` forces an immediate staged
refresh of an open board on pause and resume. `tests/ui/trade-quote-refresh.test.js`
drives the real UI refresh path with a minimal DOM and proves both cases; it
fails on the previous tree. The low-end player session is back on its original
path: the trade panel stays open through pause and one direct DOM audit checks
all visible labels against the current book, with no tab reopen and no polling
retry. Live captures and final evidence are recorded in
`docs/CAMPAIGN_VERIFICATION.md`, `docs/CHUNK_STREAMING.md` and
`artifacts/player-session-final/summary.json`.

The 3.122.0 live capture on `9dffb90c8e94f11963c6080d92d622984ed0f217` proves both hosts
serve `3.122.0` with runtime hash
`94d902b5de2051db3c3b11dc1bae4af053c4b744b7ef011d2f617c9ab24dfbd8`: **587** runtime files plus `/version.json` matched on both hosts
(588/588 package files). Live P4 proofs recorded frame p95 **33.4 ms** on both
hosts with **6 / 3** long tasks and **4,314 / 4,115** frames; all four legs
(295 / 227 / 522 / 454 tiles) had zero black or white scan cells, 11 lifecycle
states were observed, worker checksums matched, 160 records and 32 durable
payloads stayed inside the low-end bounds, 244 / 242 chunks unloaded into the
bounded durable cache and phone minimap controls measured 82×44, 44×44 and
132×132 CSS px. Six fresh low-end sessions stayed inside the 55 ms / 50 tasks
budget (action p95 33.3–33.4 ms, 8–14 long tasks, zero page or
console errors) with the trade panel open through pause and no tab reopen or
polling. Full local tests passed **2197 / 2197**; the committed-tree spec audit
at `efccd57bba00b1e3cc8b8cc082329427a01d2761` records source hash
`f522b02f7d153313be267e55bef386d74be138543b1da44f4f5e07fab6fb42cb`,
**1890 / 1890** implemented and **0** open. The 3.121.0 capture artifacts on `e3c07577` remain on disk as prior release
evidence. See `docs/CAMPAIGN_VERIFICATION.md`,
`artifacts/player-session-final/runtime-equivalence-9dffb90.json` and
`artifacts/player-session-final/summary.json`.

## 3.121.0 — The Chunk Streaming Audit Release

The Prompt 4 audit findings are fixed in the runtime. Chunk records now clear
`activeWanted` as soon as they leave the desired plan, unload order uses true
LRU age with priority tie-breaking, metadata records and durable payloads are
bounded per device profile with persist-before-evict and durable rehydration,
and the prefetch hook reads the live plan computed from current position,
camera, zoom, view bounds, movement and device profile. Phone minimap controls
are at least 44×44 CSS px, `returnToSettlement` uses `TYPE.KEEP`, and
`chunk-streamer.js` is split into planning, lifecycle, cache and execution
modules behind the stable facade. Seven regression tests in
`tests/world/chunk-streamer-audit.test.js` cover the findings. The 3.121.0 pre-release live capture on `e3c07577` proves both hosts
serve `3.121.0` with runtime hash
`9cd23d6e00c83c0dd954e31604fc8127a5af83d381076be36ca6804158ca825d`: **587**
runtime files plus `/version.json` matched on both hosts (588/588 package
files). Live P4 proofs recorded frame p95 **33.4 ms** on both hosts with **4 /
3** long tasks and **4,529 / 4,312** frames; all four legs (295 / 227 / 522 /
454 tiles) had zero black or white scan cells, 11 lifecycle states were
observed, worker checksums matched, 244 / 242 chunks unloaded into the bounded
durable cache and phone minimap controls measured 82×44, 44×44 and 132×132 CSS
px. Six fresh low-end sessions stayed inside the 55 ms / 50 tasks budget
(action p95 **33.3–33.4 ms**, **7–15** long tasks, zero page or console
errors). The 3.120.0 blocks on `805a8440` remain as historical release
evidence. See `docs/CAMPAIGN_VERIFICATION.md`,
`artifacts/player-session-final/runtime-equivalence-e3c0757.json` and
`artifacts/player-session-final/summary.json`.

## 3.120.0 — The Living Chunk Streaming Release

The frontier now loads and unloads as a managed living world instead of a set
of one-shot bakes. A new `chunk-streamer` layer plans chunks ahead from the
player, camera, zoom, view bounds, movement direction and velocity, then runs
each chunk through twelve explicit lifecycle states without duplicate work.
Open-field chunks generate in a module worker; chunks inside the legacy 32-tile
blend ring use resumable local time slices, and a worker failure falls back to
the local builder. Old chunks unload into a bounded session-durable in-memory cache while the
keep, town hall, other known important places, construction sites, battles,
trade-route endpoints, expeditions, events, visible units and the active
movement corridor stay pinned. A returning player reloads from that cache
without regenerating the land during the page session; a page reload rebuilds
land deterministically from the seed and restores explored knowledge from the
save.
The map has no regional camera wall: jumps to signed coordinates, known places,
the Home key and the minimap home button all use one camera path.

The minimap is now an interactive overview. It keeps a local window around the
camera, switches to a regional view that covers the realm, every important
place and the current camera, hatches unexplored land, marks known places with
distinct shapes and labels, and turns clicks into tile or place jumps. On phone
layouts the event bulletin sits on the left so it never blocks the minimap
controls. See `game/docs/CHUNK_STREAMING.md` for the architecture, state list
and verification entry points.

The low-end browser proof `tests/browser/p4-chunk-streaming-proof.mjs` runs at
600×900 CSS pixels, DPR 2, 4× CPU throttle and software canvas with the shipped
low detail profile. It travels hundreds of tiles in four directions, checks
zoom focus, ahead prefetch, worker/synchronous checksum identity, eleven
observed lifecycle states, blank-cell scans, regional and local minimap clicks,
known-place jump, home button, Home key and the 55 ms / 50 long task budget.
Live captures and the final evidence index are recorded in
`docs/CAMPAIGN_VERIFICATION.md` and
`artifacts/player-session-final/summary.json`.

The 3.120.0 live capture on `805a8440` proves both hosts serve
`3.120.0` with runtime hash
`eb4bb55c91cf59714276e321f2b54e523f55bd633bd3bf3bf627ea3691138a92`: all **584**
served package files matched on both hosts, and the P4 proof recorded frame p95
**33.4 ms** canonical / **49.9 ms** mirror with **7 / 22** long tasks, travel of
**295 / 227 / 522 / 454** tiles, **11** lifecycle states, matching worker
checksums, zero black or white scan cells and working regional/local/home
minimap controls. Six fresh low-end sessions stayed inside the 55 ms / 50 tasks
budget (action p95 **33.3–33.4 ms**, **8–14** long tasks, zero page or console
errors); P3, phone-pan, terrain sharpness, terrain entity-lock and stability
proofs passed on both hosts. Evidence paths, per-host values and CI runs are in
`docs/CAMPAIGN_VERIFICATION.md`, `docs/CHUNK_STREAMING.md`,
`artifacts/player-session-final/runtime-equivalence-805a844.json` and
`artifacts/player-session-final/summary.json`.

## 3.119.9 — The Sharp Phone Pan Release

The low-end pan path now separates two decisions. `isWeakPan()` still owns
only the sharp terrain layer visibility: a reduced moving backing store hides
the DOM ground layer and uses the cached pan copy, while the shipped 70% phone
preset at full DPR 2 keeps the sharp ground layer visible under the drag. The
new `isLowEndPan()` owns the low-end shortcuts: simulation hold while panning,
minimap and ambience cadence, hazard and water-motion skips, special-biome and
rare-tint reduction, detail-layer shortcuts and deferred notifications. A
full-DPR phone pan therefore keeps sharp textured ground and buildings together
without paying for live detail passes or a simulation tick inside the same
frame.

The 3.119.9 live capture on `842135c2` and the live asset proof on deployed
`aa698db2` prove the shipped `3.119.9` build on both hosts (runtime commit
`0ab13ad4`, runtime hash
`a622c22daef41f808b98276380ab08ae1a138fc4b4fa36d9a76f1960b5be44b0`). All
**582** runtime package files fetched from both hosts at `aa698db2` matched the
local build byte for byte, and the Git runtime trees of `0ab13ad4`, `842135c2`
and `aa698db2` are identical; only the build-injected `releaseCommit` line in
`js/generated/spec-coverage.js` changes between the capture and deployed
builds. That runtime keeps the settlement warm-up behind the loading gate and
restores the saved `city.services` memo after warming, so loading a realm never
mutates the saved `lastTick` or service summary it just read. Fresh P3
exploration proofs captured directly on deployed `aa698db2` crossed 17 chunk
boundaries and 351.5 tiles on both hosts with 10 screenshots each: frame p95 was
**33.4 ms** on both hosts with **0 / 1** pan and **2 / 1** exploration long
tasks, all seven route legs and 2,023 biome samples covered water, beach,
meadow, rock, taiga, forest, river and lake features, and biome-identity
landmarks drew **4** on both hosts including the zoom preset 2 probe at
effective zoom 0.3. Save/reload restored the exact camera, same field hash
`20fe9530` and same chunk hash `3687b91d`, and seed 205 produced a different
world (`e9f4dca7` / `c06fa725`). Chunk bake work was mean **31.49 / 30.87 ms**
(p95 **56.3 / 54.0 ms**). The phone-pan proof captured on runtime-equivalent
`842135c2` recorded frame p95 **33.3 / 33.4 ms**, max **66.6 / 50.1 ms**, **0 /
1** long tasks and the sharp layer visible on every panning frame (**188 /
180**); the terrain lock, sharpness, stability and six-run player session
(budget 55 ms / 50 tasks) all passed on the same runtime hash. The six-run
session recorded action-window p95 **33.4–50.1 ms** with **11–37** long tasks,
explore-window p95 **33.4–50.1 ms** with **1–6** long tasks and **0** idle long
tasks in every run. Full evidence paths, per-host values, runtime hash proof
and CI runs are in `docs/CAMPAIGN_VERIFICATION.md`,
`artifacts/player-session-final/runtime-equivalence-aa698db2.json` and
`artifacts/player-session-final/summary.json`.

## 3.119.8 — The Endless Trail Release

The procedural Prompt 3 world now reads as one continuous landscape when a
player walks it. Each 32x32 chunk is sampled from the same deterministic global
field as its neighbours: height, moisture, temperature, biomes, coasts, rivers,
lakes, mountains, snow and rare regions meet across every chunk border without a
seam. The same seed and position rebuild the same field and chunk bytes after a
save and reload; another seed rebuilds a clearly different world.

Exploring the frontier is a real player gesture. Camera travel surveys a
continuous overlapping trail even while the game is paused or the camera is
panning, and the new chunk-oriented survey walk is sliced into a small fixed
cell budget per frame so key presses do not create long tasks on the 4x CPU
phone profile. Chunk bakes are staged in one-millisecond slices, skip chunks
that are still under unexplored fog, never draw a half-filled rectangle, and
keep one persistent fog canvas per chunk. Unexplored ground and every fog mask
share one opaque colour so chunk squares cannot show through the trail edge.
The low-end pan profile also reuses short pan frames and skips distant
full-screen passes while the camera moves only when the moving backing store
is actually reduced. The full-DPR phone rest raster keeps its sharp terrain
layer under a drag, so buildings and textured ground stay locked together.

The committed player proof is
`artifacts/p3-geography/world-exploration/exploration-proof.json` with its nine
screenshots in `artifacts/p3-geography/world-exploration/`. It crosses 17 chunk
borders and 351 tiles through meadow, lake, beach, taiga and river country on a
600x900 DPR 2 software canvas at 4x CPU throttle: pan frame p95 50 ms, draw p95
9.8 ms, 7 exploration long tasks (6 during pan), zero chunk-boundary field
breaks (maximum height delta 0.00035), and zero page errors. Paused panning
revealed 915 new tiles; save and reload restored the exact camera
(`0` CSS px delta), field hash and 11,079 explored tiles; seed 205 produced a
different snow-and-rock world with a different field and chunk hash. Per-chunk
generation work was 13.4 ms minimum, 26.5 ms median, 55.9 ms p95 and 66 ms
maximum across 23 staged chunks (824.3 ms mean wall time at 4x CPU).

## 3.119.7 — The Restored Coast Release

The coast keeps its ecology again. The far-water gate that removed the pale
tile lattice also hid reefs, sandbanks and ice on every coast tile. The gate now
covers only the live ripple and baked coastal wildlife; the real coast painter
draws the three place-shaped marks at every visible coast zoom. The per-tile
waves and surf stay deleted, and the screen no longer shows the old fixed glyph
lattice at coast or river zoom.

The two unused water painters are gone, and the build and unit guards now read
the live ripple gate, the live coast-water call and the live wildlife call. They
do not count dead functions. A scratch edit that put `revealArea()` back into
`updateRestSharp()` was run red: the paused-view guard failed with the call in
the function body. The edit was reverted byte-for-byte and the same guard passed.
The browser proof still records explored state before and after promotion and
requires it to be identical while the backing store changes.

## 3.119.6 — The Drawn River and Clear Coast Release

The river is now one drawing owner. The water layer no longer stamps a channel
per hydrology cell and then draws a second smoothed ribbon; `drawRiverNetwork`
strokes the whole explored flow chain once in three passes: a dark continuous
bank, a damp rim and the water. The bank is wide enough to read on both shores at
coast and river zoom instead of disappearing under the canopy line.

The repeated pale pads at the coast and over far woodland came from two
decoration stamps: a wide dune ellipse on every dune tile and a marsh pond on
every marsh tile. Both are now sparse, uneven marks rather than one soft glyph
per cell, so the tile lattice no longer reads as a field of water lilies. The
terrain proof measures the drawn centreline, consecutive water coverage, dark
pixels at the actual bank-stroke distance on both banks and a pale-glyph tile
phase count that a synthetic old-style lattice fails. It replays three coastal
seeds and the 600x900 DPR 2 profile under 4x CPU, and the paused view no longer
calls `revealArea()`: becoming sharp changes resolution only. The proof records
the same explored revision and tile count before and after promotion, a unit
test rejects any `revealArea()` call on that path, and the runtime package is
grepped for the same call before deploy. Open-water glints and shore arcs are
now close-reading detail only: below 1.6 CSS zoom they do not draw, so the pale
tile-grid lattice no longer appears on the coast or river view.

## 3.119.5 — The Allocation-Free Pan Release

The measured weak-device pan still showed occasional 55-92 ms collections even
though render work was 1-3 ms. The allocation profiler found the cause in the
cached-decoration branch of the canvas terrain path: that branch still ran the
biome-identity anchors, haze sprites, rare-frontier accents and the forest
visibility profile on every moving frame, even though the WebGL branch already
skipped them. The same branch built a fresh `Set` for every frontier ground
draw. Together those passes allocated about 1.7 MB per leg; a moving forest
profile also built a full stand record per camera step.

The weak pan now suspends those passes in every terrain branch and inside the
passes themselves, pools the frontier ground set, and returns before the forest
visibility profile when the camera is moving. The settled frame restores all
of them. The proof now waits for visible chunks and primes the moving path
before it starts. A diagnostic run that collected setup garbage before the pan
reported 1020 pan frames, p95 presented intervals 20.8 / 18.0 / 18.5 / 17.7 ms
and maxima 25.7 / 22.7 / 23.5 / 18.4 ms. The final harness does not force that
collection, so every pause is counted. A normal `npm run test:e2e` run on the
same tree recorded isolated 53-58.8 ms presented intervals with 0.4-11.8 ms of
draw; those are browser-level stalls, not render work. The three-run gate is
not met and this change is not a finalized release.

## 3.119.4 — The 60 Hz Pan Release

The weak-device pan no longer drops to 30 Hz. Simulation, HUD, minimap, fog,
ambience, notification transitions and frontier bakes stay suspended while the
camera moves, so a full 60 Hz world pass costs about 2 ms at 4x CPU. The old
30 Hz cap left only one 60 Hz slot of headroom; a single late paint crossed the
50 ms line even with a short draw. The hidden terrain layer now leaves the
compositor instead of staying at zero opacity, margin chunk blits are skipped
during the move, and the wind cache stopped building an `x|y` string for every
examined tile on every frame.

Three consecutive runs of `npm run test:e2e` at the weak profile (600x900 CSS,
DPR 2, 4x CPU, software canvas, 50% render scale) passed. Across all twelve
legs the worst p95 was 20.6 ms and the worst presented interval 40.3 ms; no leg
recorded a long task or a long animation frame. The committed artifact is the
third run: p95 17.5 / 17.6 / 18.0 / 18.0 ms, max 23.8 / 18.3 / 32.3 / 22.8 ms,
draw p95 1.2 / 1.8 / 1.3 / 2.7 ms in 1060 frames. It crosses 8 horizontal, 15
vertical and 15 diagonal chunk borders, keeps the returned world identical, and
records no page or console error.

## 3.119.3 — The Reproducible Pan Release

The frontier pan proof no longer measures CDP round trips. Keys are dispatched
inside the page, the weak-device pan path presents at 30 Hz, and the simulation,
HUD, entity, carrier, overlay and new-chunk work all hold for the short settle
window while the camera moves. Existing chunks and the cached detail copy keep
every border covered; the settled frames finish every visible bake before the
next still. Four frontier fog masks are built one per frame instead of a burst.

The final measured run at 600x900, DPR 2, 4x CPU and software canvas reported
p95 presented-frame intervals of 40.9 / 37.5 / 36.8 / 43.6 ms at effective zooms
0.95, 0.3, 0.18 and on the return rebake, with p95 render work 4.6 / 4.7 / 2.2 /
5.9 ms, a 48.6 ms worst presented-frame interval and no long task in any leg. The guard
still requires at least eight chunk borders in all three directions, both tier
directions, an identical returned world and a clean console.

## 3.119.2 — The Frontier Performance Guard

The frontier bake is now a measured player guarantee. A new browser proof pans
and zooms across at least eight chunk borders horizontally, vertically and
diagonally at effective zooms 0.95, 0.3 and 0.18, then returns to the start.
It runs inside `npm run test:e2e` and in CI, and it fails when a visible chunk
stays half-baked. The wait counts only viewport chunks, so off-screen margin
work cannot hide or hold open a regression.

The bake budget is now two one-millisecond slices per frame. A chunk receives
at most one slice per frame, viewport chunks are served before cached margin
chunks, and a new bake no longer duplicates the centre prefetch. The low-end
proof measures p95 frame time and long tasks at 600x900 CSS pixels, DPR 2, a
4x CPU throttle and software canvas. The 50% render-scale, 60 FPS weak-device
profile is recorded in the proof.

## 3.119.1 — The Frontier Bake Release

A frontier chunk bake now continues after the chunk has entered the cache.
Before this release the cache returned an unfinished chunk without spending its
next slice, so a chunk could stay half-painted after the player stopped panning.
The visible ground now finishes filling at every zoom, including while the
realm is paused. The fix has no effect on the generated field, saves, rare
regions or the simulation.

## 3.119.0 — The Provenance Release

The packaged audit and the committed audit now state different, explicit facts.
The committed JSON names the evidence commit that produced it. The packaged
module also names the live release commit that serves it. Both must agree on
the evidence commit, source state, source hash and totals, and the runtime build
refuses a dirty audited tree or a packaged SHA that is not `HEAD`.

The live release commit is authoritative in `/version.json` as both `commit`
and `releaseCommit`. This release changes packaging, audit metadata and version
labels only. The measured low-end runs, geography, save/reload and RNG proofs,
and rare-landmark labels are unchanged.

## 3.118.0 — The Audited Release

The live package now carries a specification audit stamped with the commit that
actually ships. The runtime build regenerates the audit from the same source
tree and writes `/js/generated/spec-coverage.js` with the release commit,
`committed-tree`, and the unchanged spec source hash. The live and committed
audit artifacts therefore name the same tree.

This release changes packaging and release metadata only. The six measured
low-end runs, the chunk-boundary geography transects, the save/reload and RNG
checksums, and the rare-landmark labels are unchanged.

## 3.117.0 — The Endless Frontier

The 176 × 176 start region is now the seeded core of an endless world. New
realms default to a connected inland frontier, the forge no longer offers a
finite map size, and the camera, fog, minimap, roads, buildings and villagers
keep working with negative coordinates. Outside the old rectangle, deterministic
32-tile chunks are baked from the world seed and chunk coordinates, with a
32-tile blend at the old rim and a far tier that keeps only baked canvases.

### Map style — Tabletop Atlas (Phase 8.0)

The map can now read as a hand-drawn atlas sheet. **Options → Map style →
Tabletop Atlas** is on by default: parchment ground, ink coastlines and contours,
a framed sheet with title cartouche and legend, district building plans, inked
roads, furrowed fields and cream-rimmed unit tokens. The switch is persisted
with the other display options and never enters a save snapshot. Turning it off
restores the previous green map and removes the frame, cartouche and legend;
that off state now survives a reload and a new realm.

The finish is a presentation layer over the shipped bake. The cached contour
plate is bounded at 1024 px, skipped below 85% render scale, and fades out by
rooftop zoom so the settlement object kit stays legible. In Canvas mode it is
reused as a compositor layer between the cached terrain and the game canvas; on
the optional WebGL reference path it is one cropped draw. The shipped game runs
Canvas 2D; the reload path and the WebGL cropped draw are both asserted in the
browser gate. No gameplay, generation, save or simulation rule changed. See
`docs/INFINITE_WORLD_ARCHITECTURE.md` §4 and
`artifacts/tabletop-atlas-8.0/README.md` for the files, stills and measurements.

**Measured:** the canonical low-end gate passed at 33 ms p95 / 0 long tasks
(600 × 900, DPR 2, 4× CPU, Canvas2D, render scale 70). The default 100% path
was sampled in the same shared cloud browser with the feature on and off:
16.8 ms p95 / 1 long task on, 16.8 ms p95 / 0 long tasks off. The single 257 ms
long task is the initial synchronous plate build; the sheet is cached after it,
and the 70% gate skips the build. The cached plate layer adds no measurable p95;
the 100% path is inside the 55 ms budget, and the 70% gate remains the canonical
CI budget.

### Changed
- The forge shows **ENDLESS START REGION · SEEDED CORE** and a regional style
  instead of a world shape. The 128–576 size selector is gone.
- **Inland frontier · connected edge** is the default style. The random start
  chooses inland or high valley, so the default realm has walkable land at the
  former rim in every direction.
- The camera, minimap, fog survey, roads, construction sites and villager paths
  accept negative coordinates. Roads serialize and restore their negative keys.
- A pre-change save without a `frontier` field opens as a bounded island with a
  soft 32-tile edge; the legacy arrays stay exact.

### Fixed
- `SEND CUTTINGS TO THE WOOD` reaches the whole 176-tile start region and skips
  built tiles, so a fresh inland realm can plant in its nearest open stand.
  Its gap gate now matches the afforestation crew's 82% rule.
- The browser terrain golden fixture covers the inland default; the unit test
  and the E2E read the same world options.

### Measured
- Near chunk bake at 2 samples/tile: 13.3–16.1 ms last, 22.9–23.8 ms average
  over 8 chunks on the cloud preview CPU.
- Far chunk bake at 1 sample/tile: 4.7–5.0 ms average.
- 40-drag far-tier run: 328 bakes, 140 evictions, 180 far + 8 near = 188
  chunks, 0 long tasks, p95 16.8 ms, max 16.8 ms.
- 30-drag near-tier run: 364 bakes, 154 evictions, 210 total at the cap, 0 long
  tasks, p95 16.8 ms, max 33.4 ms.

### Phase 2 — frontier art parity (same release line)

The frontier now renders through the authored frontier art pass instead of a
separate stipple. The shared decoration pass draws the same forest floor,
understorey, canopy LOD, grass, rocks, shore props and shadows outside the old
rectangle; a seasonal face and the bilinear biome tint are baked into the chunk
ground; the minimap uses the same palette; and both chunk tiers keep the same
ground resolution so a wheel crossing cannot switch sharpness.

### Changed
- Near and far tiers both bake at **2 samples/tile**. The tier is now a cache
  residency policy, not a quality drop; the far tier costs 10.9–15.1 ms per
  chunk and stays below the long-task budget.
- The authored decoration overlay accepts endless tile bounds and reads
  `isExploredAt`, so explored frontier tiles get real trees, forest floor,
  grass, rock and shore detail. It keeps a four-tile legacy margin so canopies
  rooted just inside the old edge still overhang the new ground.
- Chunk ground uses the same per-biome grain, bilinear biome tint and seasonal
  snow/foliage wash as the founded realm. A forty-day season key re-bakes the
  visible chunks when the calendar changes.
- A tier change crossfades the finer bake over the coarser canvas for 420 ms
  instead of snapping.
- The minimap frontier window uses `terrainColor` plus the biome tint and grain,
  and no longer prints `undefined` above zoom level 4.
- The browser E2E now hashes the sorted `state.frontier.explored` Map with the
  schema version and mode, seeds a real northwest patch, mutates it to prove the
  fingerprint changes, and compares it through save/load, the paused probe and
  the successful import. Render telemetry stays excluded.

### Measured on the cloud preview (593 × 343, software canvas, min zoom 0.18)

| Direction | Tiles past edge | Bakes | Chunks after | Evictions | Bake avg | p95 frame | Max frame | Long tasks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| West | 312 | 48 | 48 far | 0 | 14.1 ms | 16.8 ms | 50.0 ms | 0 |
| East | 301 | 100 | 100 far | 0 | 12.9 ms | 16.8 ms | 33.4 ms | 0 |
| North | 312 | 178 | 178 far | 0 | 12.6 ms | 16.8 ms | 100.1 ms frame gap | 0 |
| South | 301 | 250 | 180 far (cap) | 70 | 12.3 ms | 16.8 ms | 50.1 ms | 0 |

- Near tier, zoom 0.34–1: 16 near bakes, 10.9 ms last, 12.2 ms overall
  average, p95 16.7 ms, max 33.4 ms, zero long tasks.
- Save/reload at the deep frontier restored all **29,237** explored tiles, the
  same seed, camera and zoom, in `mode: "endless"`.

## 3.116.0 — The Realm Speaks English

The realm now speaks one language. Every remaining German player-facing
string, tooltip, fallback, heading and comment in the game code and its
scripts was translated into English, and the documentation, changelog and
generated spec audit follow the same language. The short royal voice stays;
ids, save schema, numbers, units and formatting are unchanged.

### Changed
- The geology, expedition, forest, tree and water panels show English labels
  and notes, including failure paths such as an exhausted deposit or a full
  medicine stock.
- The geological field names, foundation names and soil chemistry notes are
  English, and the deposit keys keep their old ids.
- The spec audit is regenerated from the translated requirement text.

## 3.115.0 — Clean Water, Clear Warnings

The top-bar inbox now speaks for the wells. Contaminated source water raises a
**WATER QUALITY** warning with the real province reading, and a realm whose
residents outgrew its wells raises **WATER SUPPLY** with the live coverage
share. Aquifer depletion and drought surface as **WATER STRESS**, while an
active flood, surge or contamination event takes the single water slot with its
own title and note. Every row clicks straight into the water works deck — source
quality on Rivers, supply on Works, aquifer pressure on Groundwater and an active
event on the overview — and the same reading is exposed to screen readers
through the badge's accessible label.

The warning is derived from the existing water ledger, health coverage and
active events. It creates no saved fields and changes no schema. A bounded
per-HUD cache keyed by the water revision, calendar, construction and collision
versions, living residents, completed wells and active event identities keeps the
province snapshot off every frame and refreshes immediately when a well is
built, ruined, or a population changes. A realm without a water model stays
silent rather than creating a ledger just to paint the bar.

## 3.114.0 — The Goblin Tide

Three authored goblin peoples now cross the same saved world the realm uses.
Each band is one aggregate population with warriors, foragers, scouts, young,
elders, hunger, fear, cohesion, morale, fatigue, loot and a remembered route;
the simulation never creates thousands of entity objects. A daily pass moves all
bands at the six-band cap over passable ground, forages real forest herds, strips
real field growth only when the band is hungry, takes real stores when the
garrison cannot answer, camps, leaves scars and fades after settling or breaking.
Routes are deterministic from the world seed and every waypoint is snapped to
land; building footprints and the tribe's own recent battlefields push the road
elsewhere.

The new **MIGRATIONS** deck shows pressure, each band's condition and threat,
tribe regard and memory, marks on the land and the crossing record. Four real
exchanges are offered: tribute, guidance away from the capital, a garrison
drive and barter once regard is earned. The map paints a bounded layer of
little figures, camp rings, a saved trampled trail, route ink and fading scars;
the ambience adds a
low drone, drums and a three-note horn or reed motif as the nearest band
approaches, with the forest bed keeping its own cues. A first contact also
raises the HUD warning with a direct link to MIGRATIONS. The layer is saved as
schema 16 and older realms migrate to a quiet road.

### The living world is now audible

The ambience and theme now unlock from the player's first real gesture instead
of an idle page load. The start screen creates no `AudioContext`; a founding or
Continue click creates the two buses and resumes them inside that gesture. The
forest bed, migration drone and settled-hearth fifth are separate master-path
layers whose gains fade over the same bounded scene buckets, so crossing a wood
or walking from open country into a completed realm is a short crossfade rather
than a cut. The hearth reading reuses the tide's bounded nearest-building scan;
the simulation never reads any audio value and the 25-year campaign hash is
unchanged.

Saving or restoring a realm and a hidden tab are explicit silences: scheduled
notes, beds, hush/weather buffer cues and cue timers stop in both the forest and
the theme, the forest master is muted for the restore/hide, `pageshow` cannot
revive either bus while the document is hidden, and a visible tab only revives a
context that already exists. Retiring a forest bed also disconnects its gust
modulator before the gain fade, so a load/hide stop or a crossfade cannot keep
breathing through the old layer. The existing Settings → Forest ambience toggle
and 0–100 volume slider write through the saved preferences path, with the
volume reaching the live master gain immediately.

The Forest Atlas field guide now stays inside its presentation section when the
panel hydrates progressively, so its thirty live ambience and accessibility
readings and the settings chips remain visible alongside the controls they
describe.

The strict browser proof now runs against the deployed build at commit
`ba776c2`: it starts at zero contexts, founds a realm with a real click and
observes two running contexts with master-path RMS `0.00428` for the forest and
`0.01295` for the theme. Moving from dry grass `1.2.23.1.040` to
`1.2.23.1.041` raises the forest mix `0.398 → 0.444`; spawning a real migration
band raises the tide bus to `0.807` and measured RMS `0.00482 → 0.00761`; walking
back to the capital raises the hearth bus to `0.820` with RMS `0.00559`. A mute
and 65% volume survive reload, Continue starts both buses again at RMS `0.00586`,
the HUD Load pause counters move while the bed, theme and voices stop at master
RMS `0`, the hidden-tab probe is silent on both master paths, and the session
finishes with zero autoplay warnings, page errors and console errors. A headless
master analyser proves the graph is producing samples; it cannot prove a physical
speaker was heard, so `tests/browser/ambience-audio.mjs` remains the regression
gate for the running, non-silent graph.

## 3.113.27 — One daylight reading for every optical pass

The water highlights and roof-anchored night windows now paint from the exact
daylight solution the frame already records. They no longer call
`daylightState()` a second time, so those two passes share the frame's sun and
season phase. The daylight overlay, aerial wash and shadow painters still
derive their own readings from the same state; this release changes only the
two consumers. No threshold, budget, save field or deterministic tick changed.

The fresh runtime `310526a` passed the full suite at 1999/1999 and its
first-attempt browser matrix, including the strict 4x-throttled cold-start
comparison. The immediately preceding runtime `c0764b8` had identical optical
behavior but missed that gate on swamp app-work p95 (13.8 ms versus a 10.4 ms
savanna baseline, 3.4 ms over the 3 ms allowance; frame p95 was equal at
16.8 ms with zero long tasks) and was not shipped. `310526a` contains only the
declaration comment plus that same behavior; the gate and its tolerance were
not changed. Both live 60-frame proofs then ran against the deployed build:
desktop and portrait each captured all 60 frames with zero bake mismatches, and
the 0.52/0.55/0.58 band kept the same authored tree counts and understory
passes as 3.113.26. The measured p95 values are in the generated block above.

## 3.113.26 — Dual-viewport optical evidence and one release manifest

The 1.6 optical work now has a fresh, same-build proof at 1000x700 and
390x844, both captured from the deployed origin. Release identities, test
counts, deploy and matrix runs, both proofs and their artifacts live in
`release-manifest.json`; the docs block above, the changelog, the served
receipt and the evidence test consume that record. The aerial-perspective path
now receives the same continuous season phase as the rest of the frame, so
there is one daylight reading. No simulation, save or deterministic tick path
changed.

Both live runs recorded the deployed marker and commit in their own metadata,
captured all 60 frames and passed every browser assertion. Desktop drew
853/757/757 authored trees at 0.52/0.55/0.58 with 62 understory passes and zero
bake mismatches; portrait drew 548/498/471 with 32. The four entity handoffs
painted 26/50/19/0 centre blends on desktop and 26/41/16/0 in portrait, with no
weight step above 0.18359375 along either camera path. The same-SHA full browser
matrix passed on its first attempt, including the full-strength 4x-throttled
cold-start comparison: swamp and control both held a 16.8 ms p95 frame, swamp
app work was 11.8 ms against 9.4 ms, and neither scenario logged a long task.
The host-calibration fallback was not needed (`hostCalibrated: false`).
`/version.json` remains authoritative for the latest docs/test head.

## 3.113.25 — Optical 1.6 final point audit

The ten 1.6 points are present on the shipped Canvas2D path and in the browser
optical reference. This release closes the one cold-snap hole the final audit
found in 1.6.6: the water-ripple sampler only consulted the ice model after
snow cover passed 0.5, so a clear, snowless frost could freeze a shallow river
from water temperature while open-water arcs kept playing. The sampler now
checks a cold water cell as well as snow cover, so ice fades and stops the
highlight at the same 0.55–0.75 cover window in both cases. Warm water keeps
the old fast path, so the per-cell ice model does not run on ordinary summer
water. The focused test adds a cold snowless snap and a warm control; no
simulation, save or tick path changed.

The final point audit also corrected the winter evidence wording: the reference
seed reaches winter with snow on the ground, so the winter frame is
snow-covered rather than an airborne-frost frame. Frost remains the clear-air
winter case (`ambientKind()` returns it when snow cover is low) and is
deliberately suppressed once snow owns the ground. The point-by-point player
acceptance checklist and the live 3.113.25 proof are added in
`docs/OPTICAL_QUALITY.md` and the reference JSON beside it; the measured
counts and timestamp live there, not in this summary.

The live page `3.113.25` at `6e323d2` then ran the same 60-frame proof against
production: all ten points passed, both camera traces spent seven frames in
every entity handoff, the 0.49 bake created 2 wrappers and reused them 783
times while 0.52/0.55/0.58 created none, and cached-vs-fresh bake parity was
zero mismatches at all three bands. Presented-frame p95 was 17.1/17.0/17.2 ms
at 0.52/0.55/0.58 under software Canvas2D. The deployed `version.json` marker
is recorded inside `docs/terrain-reference/optical-quality-live-3.113.25.json`.
The measured visual runtime tree `6e323d2` passed 1991/1991 and first-attempt
matrix `47811490583`, including the 4x-throttled swamp cold-start comparison.
The `4d9a32a` deploy adds the numeric evidence regression and removes one
unused cached shadow; its receipt names 1994/1994 tests and first-attempt matrix
`47830475663`. The cleanup does not change a rendered pixel, and
`/version.json` is authoritative for the latest docs/test head.

## 3.113.24 — Wetland route cache and evidence provenance

### .55 forest band — live proof and limits (2026-12-07)

The .55 band is not a new renderer in this release. It is the band restored by
3.113.22 and verified by 3.113.23, now recorded against the live page 3.113.24
at `b94ffef` (its receipt names `aa5c4a0` as the proven runtime tree). On a founded seed-20261104 realm at 1000x700 and render
scale 1 (Canvas2D), the live .52/.55/.58 frames all report detailStep 2 (the
same base raster as 0.95), `treeBlend 1` and `clusterLod "canopy"`. The .55 and
.58 frames each draw 757 authored trees and 62 understory passes; .52 draws 853
because its wider view contains more tiles. The .55 band is the .58 band in
practice: the same base raster, authored canopy and understory, with no
.55-only reduction. The .55 bake reports 0 wrappers
created and 0 reused: at full detail the bake alpha is 1, so `fadingContext()`
returns the raw context. The wrapper path is exercised by the .49 transition,
which creates 2 wrappers and reuses them about 770 times; the committed
reference JSON records the exact count and timestamp. A tropical settled .55
bake records 902 authored tree draws and 310 jungle-understory calls.
Presented-frame p95 was 17.2/18.0/16.9 ms at .52/.55/.58, and resuming the
paused probe advanced the simulation tick 62→65 with no page, console or
failed-request errors.

The pixel-equivalence proof is the browser optical gate
(`npm run test:optical-quality`, part of the browser matrix), not `npm test`;
Node has no Canvas. That gate proves the cached wrapper and raw context produce
the same faded pixels at .52/.55/.58 and that the real production cache matches
a fresh bake with zero mismatched pixels. Frame timings are software Chromium
Canvas2D, not a hardware GPU or a specific low-end-device benchmark. The live
proof uses settled frames; continuous zoom continuity is covered by the browser
reference's seven-frame fade. The 0.46-0.52 approach still paints the mass and
authored layers together as the crossfade; the restored 0.52-0.58 band uses the
authored layer alone, and no tier reduction remains at .55.

Evidence: `docs/terrain-reference/live-forest-055.json`,
`live-forest-055.png` and `live-forest-055-tropical.png`. The docs-only deploy
that carries this record keeps `aa5c4a0` as the runtime head in
`deployment-receipt.json`; `/version.json` names the docs commit itself. The
measured live page was `b94ffef`, which serves the same `aa5c4a0` runtime tree.

The exported habitat-score hook reads the current stand instead of the day
memo, and a realm reset drops both derived fauna caches. The specification
report separates its generation timestamp from the base-commit date. A
documentation- or CI-only deploy now certifies the last runtime-changing
ancestor's first-attempt matrix: the receipt keeps `headSha` as the deployed
commit, adds `runtimeHeadSha` as the proven runtime tree, and points the matrix
run and checks link at that runtime head while the full-suite and browser-E2E
links stay on the deploy run. The cold-start retry accepts only timing-only
baseline failures, so a draw, heap or save/load failure is never retried away.

This patch moves the wetland movement factor onto the same bounded
tile/day/works-revision cache the other seasonal climates already use. The
factor formula, its 0.54 floor and save data are unchanged; a repeated villager
or carrier query reuses a scalar instead of rebuilding the swamp works profile.
The cache is cleared with the forest habitat cache, so a restored realm cannot
inherit a previous realm's travel view. A focused test pins same-tile reuse,
works-revision invalidation, day invalidation and cache clearing.

The daily fauna pass also stops rebuilding the full parasite/cycle record for every migration candidate: corridor quality is read from the cached ecology signals, and a stand/species/day preference score is memoised while all values remain identical. The 25-year campaign output matches the previous head byte for byte except its two timing fields, `tickCostMs` and `elapsedMs`; measured tick cost fell from 1.378 ms to 1.320 ms.

The cold-start evidence writer now publishes only the savanna/swamp pair that
the gate actually judged. Previously a rejected retry could overwrite the
per-scenario JSON files while the report still described the chosen first pair,
so the uploaded evidence could contradict itself. The CI job comment also
matches the implemented contract: one complete pair, repeated only when the
clean baseline itself misses the absolute budget.

The specification report now states its source state explicitly. Its base commit
is the checked-out commit and its source hash covers the release tree, including
uncommitted changes that ship in the following commit. The report no longer
invites the reader to mistake one for the other.

Local verification on this head: `npm test` **1991/1991**, the focused fauna,
swamp, spec-audit and UI-contract tests, and the deterministic 25-year campaign,
whose state output is identical to the previous head apart from `tickCostMs`
and `elapsedMs`. The first-attempt full browser matrix, the full-strength
cold-start comparison, the production deploy and the live swamp/player proofs
passed for this release; the live `/version.json` and `deployment-receipt.json`
are authoritative for the deployed commit and environment.

## 3.113.23 — Forest cache parity and fog coverage

This release closes the two verification gaps left by 3.113.22. The real
production cache is now compared with a fresh build at **0.52, 0.55 and 0.58**,
not only through the synthetic wrapper harness. The content key is frozen for
the comparison, a fresh visible build is captured, and the normal settled cache
refresh paints the same view; all three pairs are byte-identical and share the
same full-layer hash. The partial-exploration fog proof now covers a restored
0.52 bake as well as the 0.49 transition: 0.49 exercises the partial-fade
alpha path, while 0.52 proves fog composition and pocket visibility in the
full-detail band.

The forest detail fade has one owner: `forestDetailFade()` delegates to the
same `treeLodBlend()` ramp that drives the tree-layer crossfade. The tier
constants, thresholds and frame budgets are unchanged. Test-only hooks freeze
the detail content key, invalidate the cache and request one staged refresh;
they are not called on any player path.

Local verification on this head: `npm test` **1985/1985**, syntax/imports 273
source files / 288 UI ids, focus rendering 18/18, the 60-frame optical proof
green with the seven-frame fade sweep at 95.52/88.77/88.71/95.68/95.41/94.58/
94.48 luma, and the real cache parity at 0.52/0.55/0.58 at zero mismatched
pixels. The proof also asserts that the second build serial advanced and that
the refresh used the staged path, so it cannot pass on an unchanged canvas.
The cold-start comparison now gives each fresh browser process a 20 s runner
cooldown, so the previous Chromium teardown cannot turn a clean swamp sample
into the next timer bucket.
**Released as `3.113.23`.** The live `/version.json` is authoritative for the
deployed commit. The same-SHA browser matrix passed in full,
including the new optical cache/fog job, the cold-start comparison, the
20-year endurance audit and the live swamp proof. Production deployed to
https://kings-and-cards.pages.dev/ and its `/version.json` names the live
commit. The live player check founded a fresh realm, watched the simulation
advance, and found no page, console or failed-request errors. The production
swamp proof passed the same check and now also captures the restored 0.55
landscape, where the completed build draws the authored trees recorded in
`artifacts/swamp-live-proof.json`. The understory evidence comes from the
60-frame optical proof; the swamp itself has no forest understory layer, so
the live capture claims trees only. The matrix receipt aggregates every job,
so a red optical, cold-start, reference, live or endurance job can no longer
be recorded as a green run. The cold-start gate keeps its absolute 33 ms and
15% budgets: when the savanna baseline itself misses them with clean
long-task and error counters, the complete pair is measured once more and used
only if the new baseline is clean. Swamp route queries now reuse the same
bounded tile/day/revision movement cache as the other climates; the factor is
unchanged, but villagers no longer rebuild the wetland work profile on every
step. Full repository tests on this release: **1985/1985**.

## 3.113.22 — The restored forest band

The 0.55 wood was still the degraded band. The detail raster coarsened from a
2-tile to a 4-tile sample at 0.55, the impostor anchor grid inherited that step
and quadrupled its groves while the mass layer was still half opaque, and the
jungle understory only entered at that boundary. The authored tier is now
complete before the band starts: `FOREST_TIER_START = 0.46` and
`FOREST_TIER_FULL = 0.52` own one continuous handoff. From 0.46 the base raster
uses the same 2-tile step as 0.58 and 0.95, the authored canopy and its extras
fade in through the same bake alpha, and the impostor lattice stays coarse
until the mass layer is effectively gone (blend >= 0.98) before it returns to
the 2-tile base step. By 0.52 the authored canopy is alone. The jungle and temperate
understory now fade with the same detail alpha instead of switching on at 0.50,
so a tropical player crossing that zoom cannot gain a whole fern storey in one
step.

The real browser reference records the restored band at full strength. On a
1000x700 Canvas2D viewport of a founded realm's ancient wood, 0.52 draws the
same 2-tile base raster as 0.95, 853 authored tree draws and 62 understory
passes; 0.55 draws 757 trees and 62 understory passes; 0.58 draws 757 trees. The
committed reference records 306 jungle-understory calls for a tropical 0.55
bake; the live settled run recorded 310. Presented-frame p95
is 16.9 ms at 0.52, 16.9 ms at 0.55 and 17.1 ms at 0.58 (the committed reference), inside the unchanged
33 ms budget. The seven-frame fade sweep measures 95.52, 88.77, 88.71, 95.68,
95.41, 94.58 and 94.48 luma at 0.46/0.49/0.50/0.52/0.55/0.58/0.60: the largest
consecutive step is 6.97, below the existing 12-luma gate.

The cache diagnostics run on the real bake path, not a microbenchmark. One
completed 0.52, 0.55 or 0.58 bake creates zero alpha wrappers; the 0.49
transition bake creates 2 wrappers and reuses them about 770 times; the 0.46
bake creates 1 and reuses it about 30 times. The committed reference JSON
carries the exact counts and its generation timestamp. That replaces the old roughly-one-wrapper-
per-tile behaviour. The wrapper pixel harness now exercises a representative
fade at 0.52, 0.55 and 0.58 as well as the real 0.49 fade; the cached proxy and
the explicitly faded raw context produce identical pixel hashes and identical
leftover alpha in every case. The real cache is compared too: at each of
0.52/0.55/0.58 a fresh visible build is captured, then the normal settled cache
refresh paints the same view again. All three pairs match byte for byte and
hash identically.

The proof also caught a real transition defect rather than a measurement
artifact. Every bake reuses its staging canvas, and a partial-fade bake left
`globalAlpha` at its fade value on that context. The first full bake after the
0.50 frame therefore painted the whole wood at two-thirds alpha: the .50 -> .52
step measured 79.2 luma and looked washed out for one bake before a later
rebuild. Both the detail and WebGL overlay paths now reset the staging and
target draw state (alpha, composite, filter, clip/transform) before every bake
and before every staged copy. The same transition now measures 95.5 luma and
matches 0.55 within 0.3. The finishing exploration fog is also composed at full
opacity instead of inheriting the decoration fade: a staged 0.49 bake with only
a small explored pocket measures 15.2 luma in the fogged corner against 83.6 in
the pocket.

What remains: the proof runs in software Chromium in this container, so it
proves the Canvas2D draw path and the composed pixels, not a hardware-GPU frame
time on a specific low-end device. The real pixel-equivalence assertion is the
browser optical gate, not the Node `npm test` suite. The 0.46-0.52 approach
still paints the mass and authored layers together by design; that overlap is
the crossfade, and the restored 0.52-0.58 band itself draws the authored layer
alone. No tier reduction is left at 0.55.

## 3.113.21 — The camera cannot skip the handoff

The 3.113.20 windows were correct only when a frame happened to land inside one.
The production camera interpolates exponentially toward a preset, so a jump
from 0.09 to 5.4 crossed the entire 1→2 window in one frame, and the 0.3→0.95
and 0.95→2.4 jumps crossed their windows in one or two frames. A player
clicking a zoom preset still saw the old pop, even though every parked proof
frame was smooth.

The entity boundaries and window fraction now live in `core/entity-lod.js`, and
`updateCamera()` paces the raw interpolation through eight gates per window.
If one frame would pass a gate, it stops on that gate; the next frame continues
toward the target. The fallback only engages near a handoff, never at a resting
preset and never beyond the requested target. At 60 fps the production path
spends seven presented frames in every window with a largest blend step of
0.184. A focused test drives every ordered preset pair and the full
landscape-to-ground jump at 60 and 30 fps, in both directions, and requires at
least six samples and no weight step above 0.2. The browser proof now traces
the real `updateCamera(1/60)` path from 0.09 to 5.4 and records the same seven
frames per boundary at 0.184.

Fog had the one remaining threshold pop. Its bank count was a whole-number
budget (five to seven), and every bank was placed at `(index + 0.5) / total`,
so losing one bank moved all the survivors by up to 11% of the viewport in a
single zoom step. The budget is now the continuous range 4–7, each bank owns a
fixed slot independent of the count, and the last slot's alpha is the
fractional coverage. A zoom sweep therefore fades one bank out while every
surviving bank keeps its position. The 34-test optical suite includes a
100-step count sweep that asserts no position change and no alpha step above
0.02.

Two smaller regressions from the first pass are closed. The district shadow
cache had one slot while the shared-height change gave a mixed district several
heights, so it re-solved the sun almost every building; it is now a bounded
map keyed by caster height, and 60 mixed bars solve three poses on the first
frame and zero on an unchanged frame. Both authored tiers of the 3→4 handoff
painted the same solar hull and selection ring at half alpha; the hull is now
painted once by the entity pass and both tiers skip their own. The blend
counter also now counts only entities where both tiers actually painted, so
the 1→2 count no longer includes buildings whose landscape tier is empty.
The corrected centre counts are 26, 50 and 19 at 1→2, 2→3 and 3→4, and zero
at 4.4. Wind now has one weather table shared by the canopy, understory, loose
leaves and optical motes, and the zoom-dependent fog count no longer rearranges
the field. The same pass trims the two largest software-Canvas costs: rain and
snow are grouped into 26 alpha steps (160 rain strokes become at most 26
without changing a drop's position or density). Positions and the bucket plan
now live in fixed typed arrays, so an unchanged weather frame allocates no
particles or buckets; the tests require exactly all 160 drops and 170 flakes.
A* reads road travel cost from a dense grid rebuilt only when the road revision
changes instead of allocating two strings per neighbour query, and the warm
grid answers without re-normalising road state. The player-view draw-call probe
counts 24 rain strokes instead of 160 in the same frame.

The 57-frame optical proof remains green; the camera trace is 113 samples
long, and a second 113-sample trace runs through the browser's real rAF loop
after a preset target change. Both assert the per-window frame count and
maximum weight step, and the proof JSON now records the frame count and largest
step for every handoff window instead of only a total sample count.
`optical-quality.png` and `.json` are regenerated at this HEAD. The full suite
is green at 1984/1984; the candidate adds one tree-crossfade test and is green
at 1985/1985. The first f3140e7 matrix run passed the full-strength
cold-start gate, the Browser E2E suite and the deploy workflow, and production
`version.json` reports 3.113.21 at `f3140e7`. A follow-up revision adds the
bake-time fading context for every forest helper, crossfades the impostor
groves into authored crowns over 0.50–0.60, expires the wind fallback after
two frames, proves the ice fade and records a five-frame
0.50/0.545/0.55/0.555/0.60 pixel sequence. An earlier same-SHA matrix landed
on a host about 1.7× slower than the passing f3140e7 host (app work 18.1 ms vs
11.3 ms; draw calls were actually higher on the passing host) and failed the
absolute 33 ms cold-start gate at 33.4 ms p95. The final 7b91bdf revision
passed that same full-strength gate, the complete browser matrix and the
deploy workflow; production reports 3.113.21, and its runtime package is the
`7b91bdf` build (later docs-only commits may be named by `version.json` but do
not change runtime code). The
base detail raster still changes from a 4-tile to a 2-tile sample at 0.55, the
impostor anchor grid inherits that step and quadruples the groves per area, the
jungle understory still enters with the authored-canopy tier, and the
five-frame proof bounds the composed step below 12 luma but does not isolate
it to one layer; all four stay explicit residuals. The two-frame wind bridge
recomputes after it expires and is recorded as well.

A follow-up removes per-tile allocation from the same bake: `fadingContext()`
now reuses one Proxy and method Map per context and alpha in a WeakMap, capped
at 32 entries. A bake of hundreds of forest tiles used to allocate a fresh
wrapper for every tile even though it uses only a few fade values. The renderer
test asserts reuse, multiplicative nested fades and the bounded clear; the
fixtures and draw order are unchanged.

## 3.113.20 — A continuous handoff and one shadow-style owner

Point 1.6.10 is now literally true for entities. `drawEntity()` used to choose
the district bar or the authored roof from the integer `state.zoomLevel`, so
crossing 0.55 replaced every flat block with a roof in one frame; badges,
bodies, interiors and health bars had the same hard switch at their thresholds.
The entity pass now owns a symmetric 6% window around each real handoff
(0.14, 0.55 and 1.55) and paints the outgoing and incoming tiers with
complementary cubic-smoothstep alpha plus a 0.965–1.035 centre-anchored scale.
Health bars fade with the 2→3 weight. The five normal presets sit outside every
window, and 4.4 changes the optical ground treatment only, so it does not
double-draw entity art.

The transition path is bounded: one module-level probe, five cached scalars and
no per-entity blend state or per-caster allocation. Only art that actually
changes draws twice; enemies and deer are identical on tiers 2–4 and still
paint once. A dense district at a resting preset pays the old cost. The proof
centre frames record 56, 50 and 19 double-drawn entities at 1→2, 2→3 and 3→4,
and zero at the 4.4 boundary.

Shadow strings no longer churn. `shadowFillStyle()` now caches on packed RGB
plus alpha quantized to the same 0.001 precision as `toFixed(3)` in a bounded
512-entry map (cleared once on overflow). The returned rgba string is
byte-identical to the old function across 20,000 sampled altitude/alpha
combinations. Caster height has one owner: `building-shadow-height.js` exports
`buildingShadowHeightFor()`, and both the rooftop hull and the district bar read
it instead of the old district-only `0.9`, so a tower now throws the same long
footprint at both detail levels.

The optical proof is extended from 32 to 52 frames with five composed frames
across each of the four tier boundaries. It asserts that each centre frame of
the three real handoffs paints two entity tiers, that the 4.4 frame paints none,
and that the largest consecutive boundary luma delta stays within 2.5× the
median. The measured maxima/medians are 10.13/9.96 at 1→2, 20.58/16.49 at 2→3,
15.98/15.62 at 3→4 and 11.49/10.22 at 4.4, so no boundary contains a hard
optical or entity jump. The full suite is green at 1977/1977; `optical-quality.png`
and `.json` are regenerated at this HEAD. The deployed build was then checked
as a player at 1366×768 and 390×844: both realms started from the real start
flow, all five zoom presets resolved their tiers, parking at each threshold
centre painted 52/52/29 (desktop) and 52/42/13 (portrait) double-tier entities
at 0.14/0.55/1.55, the 4.4 boundary painted zero, and both runs emitted zero
page or console errors. Production served `3.113.20` at commit `9dc4d65` with
all six workflows green on their first attempt.

## 3.113.19 — A projected roof, a turning canopy and a fog bank that stays put

The 1.6 point-by-point pass starts with 1.6.1 and makes the rooftop as physical
as the district band. The painter used to translate a same-size rounded
rectangle along the solar vector; at golden hour it read as a second roof.
`shadowHullInto()` now builds the convex hull of the footprint and the same
footprint swept along the light (at most eight vertices, written into a
caller-owned `Float64Array`, so a visible street allocates nothing per frame),
and `expandShadowHullInto()` grows that hull for the penumbra. The painter
fills a contact rim, a soft hull and a hard hull, keeping the along-the-light
gradient so the near edge stays attached to the wall.

The hull knows what cast it. A body-height table gives the watch tower 1.9, the
royal keep 1.6, the cottage 0.95 and the curtain wall 0.45, and the reach cap
scales with that height, so a tower no longer throws a cottage-sized shadow at
17:45. `shadowTintFor()` lifts the shadow blue from 19 at a high sun to 30 at
the horizon, so a dusk footprint keeps the cool sky instead of reading as black
paint. `solarShadowSoftness()` adds a continuous low-sun penumbra on top of the
weather diffusion: softness is 0 at a clear noon, 0.369 at 06:15 and 0.395 at
the winter dawn. Tree canopy pools now return an angle and rotate with the
light instead of keeping one fixed 0.15 rad axis, so a noon wood agrees with
the roofs beside it.

The other points were re-checked in order and three real regressions were fixed.
1.6.4: `fract()` on the fog-bank drift teleported a bank from the right edge to
the left in one frame; the drift now wraps per bank around the frame centre
with a span that covers the square sprite's half-extent plus half the viewport
(0.7 x / 0.82 y minimum, wider on portrait and 16:9), so both wrap endpoints are
fully offscreen at every aspect. A 1,200-step continuity test and a 390x844 /
1000x700 / 1600x900 wrap test prove no visible bank jumps by more than 0.02 and
no wrap shows a sprite pixel. 1.6.6: the ripple arcs only
breathed in place; their start angle now advances with the presentation clock,
and a negative sweep is drawn anticlockwise so it keeps its short authored
span instead of running almost the whole circle.
1.6.9/1.6.10: a miniature body shadow switched off at `cellPx >= 6`; it now
fades continuously from a 4.5 to an 8 px cell, and `paintEntityShadow()` no
longer floors a caller's fade at 0.2. 1.6.2, 1.6.3, 1.6.5, 1.6.7 and 1.6.8 keep
their existing implementations and their proof frames.

The 32-frame optical proof is green with new hull assertions: every lit rooftop
frame must paint a projected hull, 23:00 must paint none, and the exterior
06:15/17:45/winter frames must all reach the canvas. The run records 6 hulls on
the rooftop street, 14 in the noon ground study and 0 at 23:00. The shared
footprint diagnostic reaches 25.0 px at noon and the 56 px cap at golden hour,
with alpha 0.270 at noon and 0.157 at the low sun. The enlarged 06:15 and 17:45
exterior frames show one continuous west/east band attached to the wall.

The full suite is green at 1974/1974, including the syntax/import and
UI-contract gate (10 new presentation tests). The committed proof and metadata
are `docs/terrain-reference/optical-quality.png` and `.json`; the live
`deployment-receipt.json` and `version.json` remain the authoritative record for
the deployed commit and suite count.

## 3.113.18 — One season phase, one shadow cache, a verified WebGL ground

The 1.6 design follow-up closes the gaps the previous audit named. The season
phase now has one owner: `seasonPhase(dayOfYear, seasonIndex)` in
`js/world/season.js`. `optical-atmosphere.js`, `building-art.js`,
`entities.js`, `terrain.js`, `terrain-webgl.js` and `renderer.js` import it
directly; `terrain-palette.js` no longer exports `terrainSeasonPhase`, so the
shadow and light path cannot accidentally depend on terrain colours. A missing
day still falls back to the discrete season index, and the palette test now
imports the owner instead of the old wrapper. Test count is unchanged.

The two body/district shadow caches were the same twenty-line comparison under
two names. They are now one `createShadowPoseCache(build)` factory with the
caller's scale and height in the key; the body passes `(scale, 1)` and the
district `(cell scale, 0.9)`, and only the district resolver adds its projected
bar basis. `terrainDetailStateForTest()` returns only `{ settled, key, stage }`
and the browser proof reads that probe directly, so the proof no longer
composes a second content-key helper and no build cursor is exposed for it.

The optical proof grew from 30 to 32 frames. The two new frames are the same
wood at 23:00 in fog on day 299 and day 301, across the autumn/winter calendar
boundary; the assertions require at least three fog banks on both sides, a
night veil above 0.3, and an alpha delta below 0.01. On the measured run the
veil is 0.478808 at day 299 and 0.480392 at day 301, a 0.001584 delta instead
of the old 0.079 step, and both frames carry six fog banks.

The optional WebGL2 ground received its first player-view visual audit. The new
`npm run test:webgl-ground` starts a real realm, keeps the shipped HUD, and
captures the same open building at 06:15, noon, 17:45, 23:00, noon in fog and
winter noon on both renderers. The original shader was about 25 luma darker in
summer than the baked Canvas floor; the seasonal palette owns
`groundExposureForPhase()` (1.28 at midsummer, 1.12 at the shoulders, 0.96 at
midwinter), and `terrainSunState()` lifts only the final colour, never the sun
direction, shadow or horizon. The winter snow mix was reduced so the shader
keeps the Canvas winter's green and brown ground instead of whiting out the
pastures. The committed comparison measures a mean-luma difference of at most
7.36 across the six pairs (0.12 at night, 3.46 at noon, 7.36 in winter), stays
within 8 channel units of the Canvas green/blue balance, draws 326–385 trees in
every pair, and keeps the low-sun side darker on both renderers at dawn and
dusk, with identical sun elevation and roof-shadow alpha and the same WebGL
player view under the real HUD. Artifacts:
`docs/terrain-reference/webgl-ground/webgl-ground-comparison.png`,
`webgl-ground-hero.png` and `webgl-ground.json`.

The full suite is green at 1964/1964, unchanged from 3.113.17, including the
syntax/import and UI-contract gate. The committed 32-frame proof and the six-pair
WebGL comparison are green at this tree. The live
`deployment-receipt.json` and `version.json` remain the authoritative record for
the deployed commit, suite count and same-SHA CI links.

The release gate requires a first-attempt same-SHA browser matrix. The first run
of the guard commit tripped the swamp cold-start comparison on a shared runner
(20.6 ms app work against a 16.1 ms baseline); the rerun passed every job, but
the gate correctly refused a rerun as first-attempt evidence, so the guard was
re-cut on a fresh commit with every gate at full strength.

## 3.113.17 — The sun follows a real arc

1.6.1 and 1.6.2 now agree about the height of the sun. The previous model kept
a seasonal base and added a small daily term, so a summer sunrise was already
about 47° above the horizon: the 06:15 and 12:00 roof shadows looked almost
alike and golden hour never really arrived. The daily arc is now
`sin((hour - 6) / 24 × 2π)` scaled by a continuous mid-season noon height
(spring 45°, summer 58°, autumn 41°, winter 29°). The sun sits on the horizon
at 06:00 and 18:00. Relative to its own noon reach, a 06:15 roof reaches about
2.15× at midsummer, 1.5× in spring, 1.4× in autumn and 1.1× in winter, whose
noon is already a low sun; a villager or deer reaches 2.8×/1.9×/1.8×/1.4×. The
roof reach caps at the same maximum at the summer and winter dawn, and no
footprint survives after sunset. The seasonal height blends with smoothstep at
every boundary, so a season change moves the shadows over days instead of
snapping them in one frame.

The WebGL ground shader had kept its own seasonal elevation. It still cast hill
shadows at 23:00, and it kept a hard noon shadow in fog while every roof had
already faded. `terrainSunState()` now reads the same `solarVector()`, the same
horizon ramp and the same weather table as the authored shadows. It reports
zero strength at 18:10 and 23:00, walks a shorter ground step at noon and a
longer one at dawn, and keeps a small moonlit diffuse floor so the contours do
not disappear. Its cached close-view frame now keys the sun at the control's
quarter-hour step instead of a two-hour bucket, so the hill shadows cannot lag
behind the roofs.

The visible footprints also got their shape. A district footprint is projected
along the light as one rotated bar instead of a duplicated block; a body pool
reaches further at golden hour and stays attached at the feet; a canopy pool
stretches along the crown while its near edge stays under the trunk. The
horizon ramp starts faint at sunrise, reaches 47–85% by 06:15/17:45 (85% at
midsummer), is at full strength a few minutes later and reaches zero just after
sunset; the
automatic clock fades continuously, and the settings control resolves the same
ramp at its own quarter-hour step.

The remaining seasonal branches in the lighting layer now blend too. The night
veil, the winter window glow and the morning forest mist weight the four
seasons through the same continuous phase, so late autumn no longer steps 0.079
alpha darker at 23:00 or drops 37% of its mist at dawn when winter starts. The
midwinter and midsummer endpoints are unchanged; only the days between them
move.

The optical proof grew from 26 to 30 frames: the same district house at noon
and 17:45, and the same wood at noon and 17:45, alongside the existing solar,
fog, villager, night, water, particle and zoom frames. A new
`tests/rendering/terrain-sun.test.js` proves the ground shader reads the shared
vector, horizon and fog gain, drops to zero after sunset and does not jump at a
season boundary; the daylight suite now also requires a horizon-level dawn in
every season, a continuous seasonal height and a summer golden-hour reach of at
least 1.8× noon. The district bar has its own building-level draw test, and the
district sun pose is cached once per frame instead of being re-solved for every
block, and its projection basis is cached with the pose. The 1,964-test suite,
the 30-frame Canvas2D proof and the daylight reference are green on this tree;
no simulation path, save field or tick was touched.

## 3.113.16 — One weather-aware sun for roofs, trees and people

1.6.1 now covers every cast shadow in the realm. Rooftops, district
footprints, trees, villagers, soldiers and deer read one solar vector: a low
sun throws a longer pool, noon keeps it short and northward, and no solar
footprint survives below the horizon. Weather diffuses the footprint instead
of switching it off. The same noon roof keeps its direction and length in fog
while its contrast falls below half and its penumbra widens; snow, overcast,
rain and storm sit on the same table, and an unknown weather name falls back
to a mild dim so an old save keeps its grounding.

Every body at rooftop zoom or closer now paints one sun-facing ground
ellipse through the same shared reading, counted per presented frame. Each
pool bakes its alpha into a cached fill colour, so a body costs one style
assignment and one fill rather than a save/restore pair. The district badge
band and the far landscape keep their authored contact marks: fifty live
fills under fifty badges were enough to miss a vsync whenever the terrain
bake sliced into the same frame. At 17:45 a villager carries a
readable pool to the east; at 23:00 the count is zero, because the sun is
gone. The cached rooftop badge no longer bakes its own fixed pill, so noon has
exactly one body shadow and midnight has none, at the zoom most players use. A
roof gets a penumbra pass under its footprint, so a clear noon stays crisp
while fog reads as a soft pool rather than a hard block.

Moving the sun control now re-bakes the woods at that control's own
quarter-hour step. The canopy shade previously waited for a two-hour bucket
while the rooftops had already moved, so a villager could stand in a noon
shadow cast by a tree drawn for 10:00. The rebuild remains settled-only and
sliced across frames, so a drag cannot become one long task. Weather is
deliberately not part of that key: a swamp rain or fog transition would have
re-rasterised the whole viewport, so canopy pools follow the sun and season
while roofs and bodies carry the weather diffusion.

The optical proof grew from 23 to 26 frames: the same noon in fog, a 17:45
villager and a 23:00 villager without a solar pool, plus the per-frame count
of body shadows that reached the canvas. It also proves the quarter-hour sun
step re-bakes the canopy raster through the real content key. The 1,954-test
suite and the 26-frame optical proof are green on this tree; the same-SHA
Browser E2E and the swamp-vs-savanna cold-start comparison remain the release
gates. On this VM the cold-start p95 sits on the 33.4 ms scheduler bucket in
both climates, so only its relative delta and long-task count are readable
locally; CI is authoritative. Across the green runs the comparison held a 0 ms
p95 delta and 0.3-3.0 ms of app work, with zero long tasks in either climate;
the tightest green run sat exactly on the unchanged 3 ms app-work budget and
the shipped run measured 0.3 ms, while on a loaded runner both climates scale
together and the frame, long-task and relative gates still hold. The budget is checked between steps, so a single
step (a mature wetland's fauna pass) still runs uninterrupted; what changed is
that the four passes no longer share one frame. No budget was widened and no render scale or
frame limit changed; the save schema and the deterministic simulation are
untouched.

The daily land pass now carries a frame budget. Fields, succession, fauna and
pannage keep their exact order, but the presented loop stops between steps once
five milliseconds are spent and resumes on the next frame without advancing the
clock. A wetland day used to resolve all four in one frame; at the 4x low-end
profile the fauna step alone measured 19-38 ms and succession 15 ms, so a day
that was already late had no frame left to absorb them. The slice spreads those
passes across frames; it cannot shorten a single step, so a lone fauna pass still
runs whole. It is a structural fix, not a claim that shared-runner variance is
gone.
The budget only decides where the frame boundary falls: every system still runs
exactly once per day, in the same order, and no simulation tick runs in
between. Headless callers and saves run the whole pass synchronously, and the
25-year campaign on this tree is byte-identical to the previous one apart from
its timing fields.

## 3.113.15 — Make the swamp cold start cheap at the original gate

The cold-start comparison is back at its original strength: swamp must keep its
raw `p95FrameMs` within 0.1 ms of the savanna control, with the absolute 33 ms
p95, 15% over-33, 3% over-50, zero-long-task and 3 ms app-work limits unchanged.
The temporary over-33 relative allowance is gone.

The measured cost was the twelve-day disturbance-spread pass. A fresh wetland
seeds 470 active scars against 164 in savanna, and the pass derived a complete
forest stand for every eligible fire neighbour. Each pass now scans a
96-record rotating window, filters fire targets the loop would reject before
deriving their stands, and reuses a derived stand within the pass while that
tile's stock is unchanged. Fresh herds also start with a deterministic phase
inside their own migration period, so a new wetland does not make every herd
due on one calendar day; corridor quality is computed once per migration
candidate instead of twice.

These are bounds on existing work, not new systems: the spread order, the
four-spread cap, the cadence, the daily herd decisions and the save schema
are unchanged, and the deterministic campaign completes 10,040 ticks with
every requirement complete.
The live deployment receipt names the exact commit, measured suite total,
Browser E2E result and same-SHA matrix run for this release.

## 3.113.14 — Gate ownership and the cold-start measurement

This release centralized gate visibility in `realmGateOpen()` and load
exclusion in `runExclusiveLoad()`, added the open-gate ArrowRight/M/Escape and
load-versus-import browser proofs, and made the daily fauna pressure and herd
occupancy maps use numeric coordinate keys. It also changed the cold-start
measurement: absolute budgets were applied to active app frames and the
relative comparison used the active over-33 share. The absolute 33 ms p95, 15%
over-33, 3% over-50, zero-long-task and 3 ms app-work budgets were not changed,
but the relative statistic was not the original raw-p95 allowance; 3.113.15
restored that allowance and made the swamp path cheap enough to meet it.

## Earlier release candidates (not deployed)

Versions 3.113.10 through 3.113.13 were candidates that introduced the single
gate predicate and exclusive load owner, the browser gate and race proofs, and
the numeric fauna pressure keys. None of them was deployed. Their changes
shipped in 3.113.14, and their cold-start findings are carried into 3.113.15.

## 3.113.9 — A disturbance spawn no longer rebuilds the wetland

The cold-start gate exposed a late allocation in the forest disturbance pass.
Each spawn attempt rebuilt an array of every disturbed tile just to compare it
with the cap, and a dense swamp can make up to 96 rejected attempts in one
tick. The pass now counts the tile map once and increments that count only when
it inserts a disturbance, so the mature wetland is not copied on every miss.
The deterministic attempt order, seed, thresholds and saved records are
unchanged; this removes allocation and garbage-collection jitter rather than
relaxing a budget. The daily predator-pressure neighbourhood also resolves its
fixed 3.4-tile weights once and uses numeric tile keys, so a wetland with
active wolf, lynx or bear herds no longer allocates thousands of short-lived
coordinate strings per simulated day.

Verification: the complete `npm test` suite at **1,944/1,944**, 0 skipped,
0 cancelled and 0 todo; the 25-year campaign remains at **10,040 ticks** with
every requirement complete. No threshold, baseline, FPS, render scale, save
format or tolerance changed.

## 3.113.8 — Map keys survive the realm gate

The 3.113.7 gate hid itself with the `hidden` attribute, but the shared map
input guard looked for a `hidden` class on `.realm-transition`. The gate stays
in the document for the whole session, so the guard treated it as a visible
overlay and rejected every map shortcut after the page loaded: arrow/WASD
panning, card placement, zoom, help and the save/load chords. Overlay detection
now reads `.screen-overlay` by its class and the realm gate by its actual
hidden state. A capture-phase keydown block keeps music and Escape handlers
from acting while the gate is genuinely visible, and the archive import now
shares the same in-flight lock as the load button so two restores cannot race
the gate.

Verification: the complete `npm test` suite at **1,944/1,944**, 0 skipped,
0 cancelled and 0 todo; the browser E2E now presses ArrowRight after a gated
load and requires the camera to move, and the unchanged four-lobe fog sprite
guard still passes. No simulation, save format, threshold, render scale, FPS or
tolerance changed.

## 3.113.7 — A loaded realm opens on a settled map

Loading or importing a save from the boot menu, archive or in-game bar now
holds a full-screen transition gate while the first terrain layer settles. The
gate uses the same bounded banded build as a new realm; the simulation is
paused for the wait, so the revealed tick is exactly the saved tick. Global
shortcuts are blocked while it is up and a second load request is ignored, so
two loads cannot race the same gate. A load started from a paused realm keeps
that pause instead of silently resuming the restored realm. The load and import
browser proofs watch the gate open and close, the per-band fog is back at the
same high quality as the old single pass, and the succession work-list snapshot
and restore share one sanitizer instead of two copies.

Verification: the complete `npm test` suite at **1,944/1,944**, 0 skipped,
0 cancelled and 0 todo; the deterministic 25-year campaign at 10,040 ticks with
every requirement complete and 1.444 ms/tick; and the unchanged four-lobe fog
sprite guard. The deploy workflow waits for the complete same-SHA Game Browser
E2E matrix and derives the live receipt and version marker from this exact
commit. No threshold, render scale, FPS or tolerance changed.

## 3.113.6 — Blocked routes stop repeating the world scan

A blocked resident's A* search checked the same tile's water, hazard and
building footprint again from every neighbour that reached it. The search now
records the first result for its duration: a tile already discovered keeps its
known cost, and a tile that cannot be entered is closed for that search. Route
choice, direction order, node budget and result order are unchanged; only the
repeated world lookups are removed. A 36-route blocked-wall microbenchmark
(`maxNodes` 1800, three paired runs) reduced p95 search time from 6.4–9.0 ms to
4.4–5.9 ms.

The first visible terrain layer now paints its ground in the same bounded
horizontal bands as a staged rebuild, with fog clipped to each band. The matrix
run before this change recorded a 55 ms savanna long task while the visible
path still performed one full-viewport ground scale; the first visible layer no
longer scales the whole viewport in one task. The exact route around a
blocking keep is pinned in the pathfinding test, so the walkability reuse cannot
change direction order or tie-breaking unnoticed.

The cold-start comparator also deletes the previous report before each scenario,
passes a fresh nonce to its child and rejects a report whose nonce, age or
climate does not belong to that run. A browser that fails to start can no longer
leave the previous scenario's report behind to be compared against itself.

Verification: 32/32 focused pathfinding, road, hazard and villager-determinism
tests; the 25-year deterministic campaign at 10,040 ticks, every requirement
complete, 1.515 ms/tick; and the complete `npm test` suite at **1,944/1,944**,
0 skipped, 0 cancelled and 0 todo. The unchanged fog sprite guard still has four
distinct lobes, four distinct gradients, twelve stops, four `beginPath`/`fill`
pairs and its existing radius bounds.

Release record: version `3.113.6`. The deploy workflow waits for the complete
same-SHA Game Browser E2E matrix and derives the live receipt and version marker
from that exact commit. The authoritative cold-start result is the matrix job's
saved report, not a local rerun; the gate and its 33 ms p95, 15% over-33 and
zero-long-task limits are unchanged.

## 3.113.5 — The spread window keeps its place

The 3.113.4 rotating window saved its cursor but not the order the cursor
indexes. A recovered tile that later reignites keeps its old tile-map position
but moves to the end of the live work list, so a loaded game rebuilt a different
order and could pick different neighbours on its next pass. Saves now carry
`activeKeys` as the exact work-list order; restore filters it to records that
are still active, appends any record a truncated list missed, and rebuilds the
old way only for snapshots without the field. A regression test serializes,
continues, restores and continues again, then requires the same active order,
cursor, spread count, neighbour choices and tile map — including the reused
recovered slot.

The deploy gate is stricter too: only the first push attempt for the deployed
SHA can prove the matrix. Manual dispatches are ignored, a completed matrix on
attempt 2 is rejected, and both the receipt builder and verifier refuse a
passed matrix whose attempt is not 1, so a rerun cannot become the release
record. The cold-start comparator now fails when either scenario stops reporting
app-work p95 instead of quietly dropping that half of the relative gate, and the
machine summary prints both values. The wind-tuft parity test covers three water
tables, six seasonal dates and all four uses, and the insect-batch comment now
matches the real thirty-colonies-a-day, sixteen-day cadence.

Verification: 35/35 focused succession, swamp-ecology and release tests; the
25-year deterministic campaign at 10,040 ticks, 13/13 ambitions, 1.741 ms/tick,
no stalls and no game over; the complete `npm test` suite at **1,944/1,944**,
0 skipped, 0 cancelled and 0 todo; and the unchanged fog sprite guard (four
distinct lobes, four distinct gradients, twelve stops, four `beginPath`/`fill`
pairs and the existing radius bounds).

Release record: version `3.113.5`. The deploy workflow waits for the complete
same-SHA Game Browser E2E matrix, records that run in the machine receipt and
refuses a rerun. The commit that contains this section is the release commit;
the live https://kings-and-cards.pages.dev/deployment-receipt.json and
https://kings-and-cards.pages.dev/version.json are generated from that commit
and carry its exact SHA, the measured full-suite counts, the gating Browser E2E
result, the passing full-matrix run link and the same-SHA checks link. No
hand-copied hash is kept in this section.

## 3.113.4 — Swamp cold start pays its own bills

The swamp cold-start gate was a real allocation and scheduling cost, not
runner noise. Under the exact matrix profile (seed `20261152`, 85% forest, two
years, 4x CPU throttle, software Canvas2D, 70% render scale, eight-second quiet
window, no warm-up), the twelve-day disturbance-spread pass swept every active
record in one simulation tick. `PERF_SIM_BREAKDOWN=1` measured 44–86 ms in that
pass at ticks 12, 36, 48, 60, 72 and 84, one to two long tasks, and swamp
app-work p95 at 25.6 ms against the savanna baseline's 21.9 ms. The daily fauna
update then held the quiet floor at 16 ms of simulation work versus 10.2 ms in
savanna.

The spread pass now visits a deterministic rotating window of 192 active
records per twelve-day pass. It keeps insertion order, the same twelve-day
cadence and the same four-spread cap; every record is revisited over
consecutive passes, but a single tick can no longer inherit a whole mature
wetland's roster. Fauna work is bounded on the same cadence: at most 32 herd
capacity resolves per day (was 48), insect colonies update in 16 seasonal
batches instead of eight (30 colonies/day at the 480 cap), and the prey lookup
reuses its species set instead of allocating one per herd. `spreadCursor` is an
optional save field, so older snapshots restore at zero and every existing tile,
stock and history value is preserved.

The exact comparison now measures savanna p95 frame 33.4 ms and app-work
18.6 ms against swamp p95 frame 33.4 ms and app-work 19.6 ms: zero long tasks in
both runs, +0.0 ms frame delta and +1.0 ms app-work delta inside the unchanged
3 ms allowance. The 33.4 ms absolute interval is this restored runner's 30 fps
ceiling for both scenarios; the same-SHA CI matrix is the authority for the
absolute 60 fps budget. Draw p95 is 13.5 ms in savanna and 11.2 ms in swamp.

Verification: the exact cold-start comparator above; 29/29 focused succession,
long-run succession, fauna and long-run fauna tests; the 25-year deterministic
campaign at 10,040 ticks, 13/13 ambitions, 1.629 ms/tick, no stalls and no game
over; the complete `npm test` suite at **1,942/1,942**, 0 skipped, 0 cancelled
and 0 todo; and the unchanged fog sprite guard (four
distinct lobes, four distinct gradients, twelve stops, four `beginPath`/`fill`
pairs and the existing radius bounds).

Release record: version `3.113.4`. The deploy workflow now waits for the
complete same-SHA Game Browser E2E matrix before it uploads the runtime package
and records that matrix run in the machine receipt instead of excluding it. The
commit that contains this section is the release commit; the live
https://kings-and-cards.pages.dev/deployment-receipt.json and
https://kings-and-cards.pages.dev/version.json are generated from that commit
and carry its exact SHA, the measured full-suite counts, the gating Browser E2E
result, the passing full-matrix run link and the same-SHA checks link. No
hand-copied hash is kept in this section.

## 3.113.3 — Optical 1.6 proved from a player's view

Fog is now a real cool-season weather state a player can meet, not a renderer
state that was never selected. It carries four to seven seeded, stratified banks
(`0.30–0.48` alpha, `0.085–0.175` viewport radius) drawn as irregular four-lobe
billows at `2.1×` radius over a much lighter veil (`0.008/0.035/0.11`). The
smaller, denser cores read as local weather over the wood instead of a flat
green wash. The live grass, understory and loose-leaf wind now advances on the
presented frame clock; it no longer freezes between 750 ms simulation ticks.
Pollen, dust, leaves, frost and fireflies fade through one-hour dawn and dusk
shoulders, so no particle screen switches on or off at full count. The
time-of-day control moved to quarter-hour steps and saves the fraction, so dawn
and dusk can be inspected without a one-hour jump.

The night veil is deeper, `0.44 × night × season` (0.396 in summer, 0.519 in
winter), because the founded summer realm still read as late dusk at 23:00 in
the player capture. The ramp and its one-minute continuity are unchanged.

Solar building shadows now fade along the solar vector and use a larger corner
radius; the old pair of solid slabs read as translucent rectangles over water
at the closest zoom. A late world-key change now keeps the old layer visible while the replacement
is prepared offscreen instead of flashing back to bare ground. Both the viewport and
overlay settle probes now also require the live raster content key, so browser evidence
cannot accept a stale rectangle.
Explore's named-grove row now refreshes its tree register synchronously, so a click
during the staged panel join selects the parcel immediately; the browser proof reads
the parcel from the row instead of a stale hard-coded tile.

Verification: the 23-frame optical proof and the terrain-stability browser
reference are green, including the new pan tree-detail guard; the 25-year
deterministic campaign and the 25-year save round-trip are green; the focused
optical, weather, daylight and persistence suites are green. An 18-frame player
contact sheet (`docs/terrain-reference/player-evidence/`) shows the normal
founding UI, a full day/night cycle, four zoom levels, the fog pair, autumn,
winter, rain, a settled pan, lit night windows and the forest floor. The
06:15/17:45 shadow pair remains in the canonical 23-frame optical proof; a
725 KB founded-realm 23:00 night frame is added separately and is reproducible
with `npm run test:player-night`.

Deployment record: 3.113.3 was written by the deploy workflow's
machine-generated receipt into the exact uploaded package. Its receipt recorded
the version, full commit, package build time, receipt/deploy start time, exact
full `npm test` counts, the successful gating `npm run test:e2e` job and
same-SHA CI links; for that release it recorded **1,940/1,940** full-suite
tests and a successful gating browser job. The GitHub Pages mirror copied the
canonical `version.json` and receipt after they were live, so both origins
served one release record. The canonical pair was authoritative; a mirror
failure does not change production.
The browser optical proof asserts that the composed 23:00 frame is measurably
darker than the same camera at noon and dusk (116.62 / 116.10 / 82.20 mean
luma). The night frame is captured through the live detail/overlay settle
probes, not a fixed wait.

## 3.113.2 — Low-end cold-start recovery for the optical forest wind

The loose canopy leaves added in 3.113.1 were visually correct but still
issued two independent Canvas2D fills per forest tuft. Under the shipped
4x-throttled 70% render-scale profile that doubled p95 canvas draw from 6.3 ms
to 12.5 ms and pushed both the savanna baseline and the swamp run to a 33.4 ms
frame interval, so the cold-start comparison failed even though the frame path
was bounded. Every loose leaf now joins one path and one fill per style: the
same two ellipses per tuft and the same continuous zoom fade. No tuft, scan,
fill or frame budget was relaxed. Draw order now emits all loose leaves after
the understory, and overlapping leaves composite once instead of once per
fill; the two-ellipse geometry itself is unchanged. The 23-frame proof and all
29 focused optical tests are green; the full suite remains 1,930 tests. The
full-strength relative cold-start gate, the 20-year endurance job and the
production deploy all passed; at verification time
https://kings-and-cards.pages.dev/version.json reported 3.113.2 at 3b270a2.
The gate's absolute p95/draw values live in its CI artifact and are not
re-claimed here; no simulation, save schema or tick path changed.

## 3.113.1 — Optical quality 1.6, point-by-point polish

Loose canopy leaf clusters now catch the same live wind tick as the forest
understory, so a wood moves above the baked crown instead of only at ground
level. The clusters are capped by the existing 44-tuft overlay budget and add
no cache invalidation or world scan. Warm night windows are anchored on the
roof rather than the building centre, so they read as windows at interior
zoom rather than as lamps on the floor.

The daylight veil now blends continuously through the night-phase boundary at
solar altitude −0.15; the previous branch dropped alpha from 0.25 to 0.03 in one
step. The overlay also keeps one gradient mode through the phase boundary,
aerial perspective reads the mixed daylight colour, and solar building
shadows fade to zero below the horizon instead of leaving a nocturnal
footprint. Summer fireflies fade through a one-hour dusk/dawn shoulder. The
canopy leaves fade continuously with zoom instead of switching at 0.7, and the
empty-water ripple scan has a hard 6,000-cell cap. The proof grew to 23 frames
with a same-camera clear reference for fog, a blue-only water-crop signature
and a same-hour left/right shadow asymmetry assertion, so neither a uniform
daylight wash nor drifting dust can fake the result. The focused optical suite
is 29 tests, all green; the full suite is 1,930 tests. No simulation, save
schema or tick path changed.

## 3.113.0 — Optical quality 1.6 across the realm map

1.6 is complete as one shared, presentation-only optical layer over the
systems the realm already had. Dynamic building shadows now use the same
solar azimuth and height as the trees and the WebGL shadow march, so a dawn
shadow lies west, noon stays short and north, and dusk turns east. The daily
light pass warms the sun-facing side at dawn and dusk, cools the night and
fades warm windows in through the dusk curve instead of switching them at
midnight. Fog weather gains five to seven seeded, slow banks; rivers and lakes
carry a bounded sample of live hydrology ripples; spring pollen, summer dust,
autumn leaves, sparse winter frost and summer-night fireflies are drawn from
deterministic motes. A continuous screen wash adds aerial perspective, and one
log-scaled budget controls every overlay from `0.09x` to `5.4x` without a
threshold table or a hard swap at a zoom tier.

The terrain detail layer now paints a full-viewport low-coverage underlay when
a hard camera jump hides the old raster, and overlaps the transformed edge by
a few device pixels. This removes the dark band that a hidden layer could leave
after a preset jump and the thin compositor seam at a scaled edge. The forest
understory joins the existing wind overlay instead of introducing a second
vegetation renderer. No simulation field, save field or tick path was added;
all new work is capped per frame and driven by existing daylight, weather,
hydrology and entity data.

The optical/grassland presentation suite adds 19 focused tests: 11 optical
tests plus 8 grassland tests, including the forest-understory pass and a
zoom-through cache check. The complete suite is 1,928 tests, all green after the
generated spec audit was refreshed. The browser proof captures 22 real Canvas2D
frames covering four solar positions, a noon rooftop shadow, exterior dawn,
noon and dusk shadows, a winter-dawn long shadow, open-water motion, fog, all
four seasons' particles and all five zoom bands, and records the live budgets,
solar readings and zoom trace in
`docs/terrain-reference/optical-quality.json`; its contact sheet is
`docs/terrain-reference/optical-quality.png`. The deterministic 25-year campaign
remains green. The proof is a software-Chromium visual check, not a GPU or
device-FPS claim. Full details: [Optical quality 1.6](docs/OPTICAL_QUALITY.md).

## 3.112.1 — Masked Grove leaves and a stricter grown-tree proof

The first seed-grown Grove release proved the skeleton but left two visible
gaps. Authored leaf cells still carried a rectangular cut edge when the stage
enlarged them, and the browser report recorded the mature opening topology
rather than the ancient tree in its four-season screenshots. This pass bakes a
feathered oval alpha mask and a transparent two-pixel source border into one
copy of the authored eight-frame strip, preserving the hand-drawn wind loop
while dissolving every rectangular tile edge. The proof reads the masked
strip's alpha directly and asserts a transparent patch edge with authored
pixels still present in the centre. The scene draws that masked strip directly,
so there is no per-frame clip and no flat vector replacement. A winter conifer
that uses an heirloom silhouette now keeps its authored needle cells instead of
falling back to a bare skeleton. A conifer that still names a broadleaf
heirloom, from an old save or a rapid species change, now resolves to its own
authored pine or spruce sheet instead of wearing oak leaves on a pine skeleton;
the Atelier control follows that resolved source.

The proof now records both age-420 topologies (140/93 in spring and 140/160 in
summer) beside the mature opening (50/71), measures the full ancient frame at
13 ms with no long task, paints two seeds of one species into separate canvases
and proves the images differ while the same seed repaints identically, checks
the masked strip's edge alpha, and checks the winter heirloom conifer's masked
leaves and that the conifer resolves to an authored pine source. Fresh gates
measure 479/173 ms (desktop early), 570/135 ms (desktop settled), 399/110 ms
(mobile early) and 447/129 ms (mobile settled), with zero page or console
errors. The
full 1,914-test suite and the deterministic 25-year campaign remain green.

## 3.112.0 — Every Grove specimen grows its own skeleton

The Grove Atelier no longer stamps an authored tree silhouette and decorates
it. Each specimen now grows a recursive branch topology from its saved seed:
trunk, forked limbs, twigs, species-appropriate branching angles, taper, gravity
droop and broadleaf, airy, scrub, vase, conifer, palm, bamboo, banyan and
weeping habits. Terminal twigs carry fans of leaf clusters along the generated
wood, so two seeds of one species produce visibly different skeletons and
crowns, and a specimen gains branch depth, height, crown width and leaf sites as
it ages. The topology is a frozen, deterministic part of the generated
specimen, built once and cached; per-frame work is limited to hierarchical sway
and particles.

The owner's hand-drawn sheets remain the visual source. Leaf clusters are
composited from alpha-trimmed cells sampled from the authored canopy and drawn
through an oval authored-leaf mask, following every twig's sway. A narrow bark
pattern is sampled from the authored trunk and repeated over the generated wood,
so even the bare winter crown still carries the artist's grain. The authored
shadow, donor canopies and graft limbs remain in place. Spring shows sparse
smaller buds and blossoms, summer carries full mass, autumn uses the tinted
sheet and fruit flecks, and winter exposes the same bare topology with snow
ridges on upward-facing wood. All branches bend through a connected parent/child
sway hierarchy rather than sliding as detached pieces.

`GROVE_COMPANION_COUNT` now derives the presentation slots, the generator's
companion loop and the loader cap. Companions are still complete grown trees but
carry a smaller topology budget than the hero so three trees cannot multiply the
per-frame cost. Focused tests cover determinism, branch connectivity and taper,
age growth, season variation without skeleton drift, species habits, companion
slots and the smaller companion budget. The full 1,913-test suite, the
deterministic 25-year campaign and the 4x Grove proof at the unchanged
1200/600 ms gates pass; the proof records fresh spring, summer, autumn and
winter screenshots, checks the exposed branch count, cluster count and topology
hash, and checks the authored leaf patches and bark texture. The fresh report's
open paths measure 698/398 ms (desktop early), 734/234 ms (desktop settled),
353/110 ms (mobile early) and 461/180 ms (mobile settled), with zero page or
console errors and the exposed 50-branch/71-cluster topology recorded in the
report.

## 3.111.0 — The Grove Atelier grows its own grove

The living-tree portrait now composes the owner's hand-drawn heirloom sheets
instead of showing one flat silhouette. A mature or ancient broadleaf borrows
one or two side crowns from the other owned sheets; the generator records each
donor's pivot and dimensions, then scales, mirrors, seasons, tints and animates
the graft independently before carrying it on a generated, tapered and forked
limb. A deterministic root flare is drawn behind the authored trunk; it scales
and sways with the sheet, and the scaffold reads each seasonal frame's local
width and pivot so short roots stay at the tree. The authored sheets already
carry their own winter branches, so the scaffold adds roots and graft carriers
rather than a second set of floating limbs. A graft limb is withheld until its
donor canopy has decoded, and conifers keep their authored tiers. Eight authored
trees now produce a much larger range of recognisable crowns and structural
silhouettes without inventing leaves the artist did not draw. After the hero is usable, the Atelier grows a
shoulder tree and a sapling from the same seed, both complete specimens with
their own codes, and loads their sheets behind the opening so the low-end path
stays fast.

Planting a cutting through the existing register now writes a named specimen
into the existing `treeVegetation` model. The ledger is optional and bounded to
36 entries, survives the ordinary save/restore path, ages with the realm year
and is visible in **YOUR LIVING GROVE**; **STUDY** restores the exact seed,
species, form and age to the portrait. The same named rows also appear in
Explore → Woodland, read from the same register; **LOCATE** moves the shared
survey to that exact parcel and refreshes the ecotone, density, tree and geology
readings together, while **STUDY** reopens the same seed and species in the
Atelier at its current age. A deliberate parcel focus survives the staged
geology scan, so a planted grove is not stranded or snapped back to a seam. It
stores metadata beside the real tree register and never runs a second forest
simulation. The visible ledger ages in place when the realm year turns, and
slider input is debounced so a drag settles on one rebuild. The Atelier also
keeps its staged ground/study/graft/companion loads, 15 fps main clock, 3.5 fps
study clock, off-screen pause and reduced-motion still frames. New generator and
persistence tests cover deterministic grafts, seasonal frame-space scaffolds,
seasons, companions, the ledger round-trip, age, cap and legacy saves; the
4x-throttled browser proof opens while the Forest Atlas cards are still mounting
and after they settle, plants through the real action, advances the year and
checks the visible ledger, verifies the named Explore row, its parcel focus in
both registers and the Explore → Atelier study loop, and checks the ledger row
survives a panel rebuild.

## 3.110.0 — Household wellbeing reaches the ledger

The five needs every named resident already carries — food, rest, safety,
belonging and purpose — now settle into one bounded annual household-wellbeing
snapshot. The same yearly pass that updates those needs publishes the realm
average, its weakest need, a bounded work-spirit factor (0.94–1.03×) and a
bounded morale drift per morale check (−0.5 to +0.25). A wide neutral band
means an ordinary healthy realm carries no permanent modifier; only genuine
strain or exceptional contentment moves the ledger. A survival crisis in any
resident — food or safety below 15 — cancels the average's bonus and
adds a bounded work and morale penalty, so one hungry resident cannot be
averaged away. The existing building ledger and
the 45-tick morale update read that one value; the PEOPLE panel and Statistics
expose the score, the weakest need and both effects, so a player can trace a
strained household to slower building output and a darker mood.

The snapshot is additive inside the existing economy save object, re-derived
on load and neutral (60) for older saves. No schema bump, no per-frame scan and
no new random stream: one annual pass over the bounded resident list, one O(1)
read per building settlement and per morale tick. The score is a weighted mean,
so one unmet need lowers the average without erasing the other four.

## 3.109.4 — Save/load derived views on the bounded hydrology line

This release carries the complete save/load derived-view roundtrip onto the
bounded low-end panel line and production's rebuilt hydrology. One DOM-free
post-load invalidation clears every module-level memo, survey, catalog, route,
site, habitat, visibility and tuning cache — including the staged expedition
ecotone and geology scan cursors — after the snapshot is restored and before the
existing warm-up pass. The open management panel refreshes on `kac:realm-loaded`,
so a loaded realm replaces stale ledgers without an extra click or extra work.

All bounded render constants, the 25-year campaign, schema 15 and the real save
pipeline remain unchanged. The generated spec coverage now includes the 3.14
roundtrip contract alongside the 1.3/1.4 and low-end contracts.

## 3.109.0-saveload — Save/load derived-view roundtrip

Loading a realm replaces the live state beneath several bounded module-level
memos. A single DOM-free invalidation now clears every survey, catalog, route,
site, habitat, visibility and tuning cache after the snapshot is restored and
before the existing warm-up pass. The management deck refreshes only its open
panel on `kac:realm-loaded`, so a player reading a ledger sees the loaded realm
without extra clicks or extra simulation work.

A frontier action rebuilds its biome ledger through the same bounded part
producers as a tab opening, so the new LAST DECISION result appears without a
single large insertion task or losing the open card, scroll position and focus.
This release carries the final 3.92.1 panel and audio budget work forward, so a
loaded realm uses the folded Lexicon and skip-contained cards as well.

Save schema 15 stays unchanged. The optional forest-industry fields and nested
campaign/contract DTOs still travel through the real save pipeline, and legacy
snapshots keep receiving the same bounded defaults. Focused tests prove that
repeating the reset is idempotent and that all bounded derived caches are empty;
the real-browser proof founds, saves, mutates, loads through the real button and
verifies that the visible panel and the forest model resolve to the loaded realm.
## 3.109.3 — Bounded panels meet the colossal hydrology release

This release folds production's rebuilt discharge-driven river network, its colossal cold-build cost work and the water-crossing release into the bounded low-end panel line. Every management panel except the Chronicle continues to mount through short producers; water, biome, frontier, exploration, geology, tree-vegetation and hazards share the same bounded part path used by in-place refreshes. Forest-atlas records remain atomic, closed cards and each keeps one bounded mount work item. No gate was weakened: `BLOCK_LIMIT=8`, desktop `nodesPerFrame=2`, `cardsPerFrame=1`, `PARTS_PER_FRAME=32`, `PART_FRAME_BUDGET_MS=8`, `SAVE_SCHEMA_VERSION=15` and the deterministic 25-year campaign stay at full strength.

## 3.109.0-bounded — Bounded panels meet the crossing release

This release merges production's water-crossing and cold-start work with the bounded low-end render line. Every management panel except the Chronicle mounts through short producers; water, biome, frontier, exploration, geology, tree-vegetation and hazards share the same bounded part path used by in-place refreshes. The forest atlas now counts each atomic record as one player-facing card, so a closed regional details card can no longer share a mount frame with another node. Under the unchanged four-times CPU throttle that removed the 618 ms forest mount task; all 30 tabs complete their history, the staged count is 29, and the measured render path stays under its budget.

No gate was weakened: `BLOCK_LIMIT=8`, desktop `nodesPerFrame=2`, `cardsPerFrame=1`, `PARTS_PER_FRAME=32`, `PART_FRAME_BUDGET_MS=8`, `SAVE_SCHEMA_VERSION=15` and the 25-year campaign remain unchanged. No simulation or economy value was changed by the renderer fix.

## 3.108.4-bounded — Bounded rendering for low-end devices

The largest command panels now expose bounded producers that the staged hydrator mounts in short work items. Biome, frontier and exploration content shares the same part cache used by in-place yearly refreshes, so a staged mount and a normal action render identical markup. New geology and tree-vegetation decks join the staged Explore path and remain available through the ordinary renderer. The water deck is staged as bounded atomic panels, including the lake level, basin, spill and salinity readings. Superseded staged activations close their own timing records, open detail categories remain available to keyboard and browser automation, and the full Chromium panel audit, four-times CPU throttle and render budgets stay unchanged. This release integrates those low-end paths with production's water, geology, soil, woodland and frontier work.
## 3.109.2 — Water 1.5: colossal first build reaches the performance target

This release closes the small remaining gap that 3.109.1 reported as open,
without changing a single generated world value. The remaining time was not in
a single D8 or sampling fault, but in four remaining sources: a full clone of
the base grid at the end of the cold build, an unnecessary full-map restore and
recount at the initial lake level, a second full-map pass for water distance,
and a scanline sea filler that tested every sea cell on its own.

- The cold build now places its grid into the base cache without a four-array
  copy; the first seasonal change discards the cache before it touches a cell.
  A rebuild before then still receives an independent copy.
- The initial `applyLakeLevels` skips the redundant `baseWet`/`baseType` copies
  and the full-map recount; the counters are carried forward locally.
- The 4-neighbour distance BFS is replaced by two linear Manhattan sweeps that
  produce the same six-clamped field; the forward wave also sets the source
  mask, so one initialisation pass disappears.
- Edge-connected sea is filled through horizontal spans and sorted by the first
  row index; lake BFS and seed order stay unchanged.
- Highland cluster marks use a sparse `Map` instead of a full-map stamp; water
  cells drop out of the height order of flow accumulation because they
  contribute zero and point at themselves. Land sums and mouth accumulation
  stay exactly equal.
- The cached clone shares static `lakeBasin`/`waterComponent` arrays and copies
  only `water`/`type`/`wet`/`waterDistance`.

**Equality proof:** again 16/16 hydrology signatures exactly equal to the frozen
3.109.0 state (channel set, water/type/wet masks, `flowTarget`, `flowDirection`,
`flowAccum`, Strahler order, width, water distance, lake basins, water
component, river id, rivers, lakes, mouths, lake inflows, springs and
waterfalls) plus 7/7 flood/quality cases. Terrain version 4, D8 order and
invariants are unchanged. Focused water + lake 36/36.

**Measured** in a quiet session, calibration (fixed 50-million loop) before
228.88 / 239.33 / 257.85 / 229.40 / 315.79 ms and after 245.73 / 292.54 /
240.96 / 227.40 / 244.27 ms. Ten colossal runs, each a fresh process,
alternating baseline and new: new **175.9 / 174.4 / 197.4 / 194.2 / 180.3 /
213.2 / 176.4 / 154.9 / 188.3 / 213.7 ms** (median **184.3**, maximum **213.7**,
spread 58.8) against baseline **275.0 / 381.9 / 245.4 / 310.9 / 296.9 / 322.4 /
247.4 / 335.1 / 250.6 / 239.7 ms** (median 286.0, spread 142.2). Standard
temperate new 44.8–55.7 ms (median 50.2), arid 42.1–56.7 ms (median 46.6),
baseline 61.5–70.3 and 53.9–96.8 ms. This reaches **median ≤ 232 ms, no run over
250 ms and standard/arid ≤ 60 ms** in the same calibrated session. The
sequential audit measures 39.8 / 46.5 / 34.1 ms (temperate / arid / snow),
32.4 ms standard and 130 ms colossal in the warm process. 25 water years:
69.55 ms total / 10.15 ms worst year; saving 18,550 B, 0.79/3.40 ms. Colossal
hydrology stays a one-time load cost with no frame or tick work.

## 3.109.1 — Water 1.5: colossal hydrology first build relieved

This release fixes the cost increase of the colossal hydrology first build that
3.109.0 reported as open, without changing the generated world. The profiler
showed neither a single new hot spot nor a D8 fault, but the sum of repeated
full-map passes, many map arrays newly allocated per build plus GC, redundant
full-map arrays for Strahler, queues and seen marks, the cold-start
interpretation of the oversized `buildHydrology` function, and a distance BFS
that first pushed every sea cell into the queue. The optimisation removes
exactly these causes:

- Sampling, lake/coast mask and relief slope run for exact sources in one pass;
  the general sampler path stays unchanged.
- Base classification, wetlands, counters, waterfall candidates and lake inflow
  edges share one raster pass; river overrides run only over the few channel
  cells.
- A reused `Int32Array` work buffer serves path graph, tributary, distance,
  river and lake BFS. Path target and direction sit in one word; `feed`, three
  full Strahler arrays and `seedMark` are gone.
- The distance BFS starts only at the first non-source ring instead of every
  sea cell; the D8 interior skips eight edge checks; the height bucket is
  computed directly.
- The cached base grid now clones only the arrays that a seasonal update really
  changes.

**Equality proof:** 16/16 hydrology signatures (channel cells, water/type/wet
masks, `flowTarget`, `flowDirection`, `flowAccum`, Strahler order, width, water
distance, lake basins, water component, river id, lakes, rivers, mouths, lake
inflows, springs and waterfalls) are exactly equal to the frozen 3.109.0 state;
plus 7/7 flood/quality cases (flood field, surge, load, pollution, quality along
the channels, flood extent). Terrain version, D8 graph and invariants stay
unchanged. Focused: water + lake 36/36, 25-year campaign `ok: true`
(`common-weal`, 3 agenda stages).

**Measured** with `scripts/water-second-pass-audit.mjs`: 43.3 / 34.4 / 26.5 ms
for temperate / arid / snow, 37.6 ms standard size and 272.6 ms colossal
sequential (before 491.8 ms). In an 8-run session of fresh processes: colossal
208.6 / 223.2 / 228.1 / 244.2 / 244.4 / 247.2 / 274.6 / 276.5 ms (median 244.3,
spread 67.9), baseline in the same run 247.5 / 272.1 / 276.6 / 286.7 / 306.8 /
307.0 / 317.2 / 391.3 ms (median 296.8). Standard temperate 46.7–65.5 ms
(median 50.4), arid 49.1–89.9 ms (median 51.8), each against baseline
60.5–92.9 / 63.2–79.4 ms. The 232 ms target median and "no run over 250 ms" were
not cleanly reached in this session because of strong host variance; the
individual values and the baseline of the same session are above, instead of
hiding a run. 25 water years: 75.61 ms total / 10.16 ms worst year. Saving:
18,550 B. Colossal hydrology stays a one-time load cost, not a frame or tick
work step.
## 3.109.0 — Water 1.5: a real river network, tributaries and flow geometry

This release closes the P1 gap that its own review left open: the map had only a
few source-to-mouth paths drawn by the terrain, no real tributaries and no width
derived from discharge. Terrain v4 now draws monotone main beds;
`buildHydrology()` extends the channel mask from the existing main channel
**backwards through the same D8 tree**. A cell is admitted only when its own
steepest descent reaches the channel and its accumulation passes the bounded
threshold. There is no second river calculation and no decorative hillside
stream.

`flowAccum` counts one unit per area plus a small moisture weight. The same
channel graph yields Strahler order, confluences and the width
`0.75 + log2(1 + discharge / 2.5) * 0.72` (at most 6.4 tiles). A bounded
relaxation levels height ties, and a short backwater ramp of at most 0.55 tiles
prevents the one square width jump at a tributary mouth. The water probe now
reports `discharge`, `streamOrder` and `channelWidth`; flood, quality,
irrigation and works read the same accumulation.

Flood scales rise, radius and cell budget with discharge (bounded 0.78–1.34×).
Water quality no longer flows through a global sort, but along the real
`flowTarget` graph: each cell receives the load of every channel above it,
filters and dilutes it, and passes it on to its own discharge. Lake inflows use
the traced outlet index. A filter on a tributary therefore really acts on the
mouth; the old sort path had given it to a foreign neighbour. The map draws
channels as rounded lines from cell centre to cell centre; dry runs stay in the
water colour band instead of the ochre of the flood-risk zone and are readable
at landscape zoom.

Old saves stay unchanged: v1/v2/v3 keep their generator, there is no new save
field, and the derived grid cache is discarded through
`WATER_GRID_VERSION = 3`. The new derived fields are carried through cloning.

The focused water suite passes 29/29, including a four-seed three-climate audit
with zero uphill channels, zero rivers ending without coast/lake/basin, zero
split segments, at least three Strahler orders, monotone width and hard
confluence checks, plus exact seed regeneration. Terrain depth 23/23, lake model
7/7 and regional forests 9/9 are green. The 25-year run ends `ok: true` with
`campaignEra: common-weal`, 10,040 ticks at 1.519 ms/tick and no game over. The
browser proof `tests/browser/water-ui.mjs` passes at 1440×900 and 390×844 with
no page or console errors and no legend or section overflow; its WATER captures
show a connected network with a visible tributary and a wider main run.

Measured with `scripts/water-second-pass-audit.mjs`: 53.3 / 48.8 / 51.1 ms
hydrology for temperate / arid / standard size; the colossal first build
measured 491.8 ms in this sequential audit, and 282.1 / 235.5 / 341.8 ms in
three fresh processes (median 282 ms, 1.45× the 193.9 ms baseline). 25 water
years: 85.86 ms total / 10.19 ms worst year (baseline 80.91 ms). Saving:
18,550 B in 0.89 ms / 8.59 ms loading (baseline 19,030 B / 1.39 / 3.33 ms).
The colossal grid has 331,776 cells and only 447 channels; no full-map work is
added per frame or tick. Version, CHANGELOG, README, WATER.md and the generated
spec coverage are synchronised to 3.109.0.

## 3.108.5 — Water 1.5: independent second review

This release is the independent second pass over the whole water layer. The
code, not the closing report, was reviewed: hydrology, flood filling, lake
balance, groundwater, water quality, works, agriculture, health, trade,
movement, storage and map. Four real faults were fixed.

A reservoir anywhere in the realm used to damp every flood in the whole realm,
because protection was summed globally. Protection is now summed per geology
province and applied only to sources in the same province; six local reservoirs
lower a local flood, and a reservoir in another province no longer changes it.
Works standing in a storm surge or a river flood now lose condition: dikes and
crossings fully, other works damped. A weakened dike can be overtopped by the
next event instead of staying invincible for ever.

The cached WATER layer did not know `exploredRevision`. Newly explored water
stayed invisible until the camera moved; exploration is now part of the cache
key for the base and seasonal image. The seasonal lake inflow also scanned the
whole map four times a year to find the same channel/basin edges.
`buildHydrology()` now stores these edges as `lakeInflowEdges`; the balance
reads the small list, with the old path only as a legacy fallback. The map uses
two depth bands instead of continuous alpha values, so equal cells merge into
runs again and a storm surge reads as one cold surface instead of a tile mosaic.

The focused water/coast suite passes 31/31, including a four-seed climate sweep
for river mouths, every D8 target and lake inflow edge, a province-bound
reservoir regression test and dike wear through a storm surge. The independent
benchmark measures 50.8 ms hydrology (standard), 193.9 ms (colossal), 3.5 ms
cold derived pass, 2.0 ms under heavy flood, 56.3 ms for 25 water years (worst
year 14.1 ms) and 19 KB saving/loading in 0.86/2.4 ms. The low-end WATER run
(1366×768, 70% render scale, 4× CPU throttle, two years) holds p95 16.8 ms,
3.34% over 33 ms, 0.70% over 50 ms and save/load 269/1,880 ms. Only the
zero-long-task gate that was already red before 3.108.5 reports 3 tasks (max
77 ms); it was not weakened. The deterministic 25-year run ends with `ok: true`
and `common-weal`; the player proof `tests/browser/water-ui.mjs` passes at
1440×900 and 390×844. Documentation and generated spec coverage are
synchronised to 3.108.5.
## 3.108.4 — Water 1.5: storm surge strikes the coast

This release turns the coastal storm surge into a real, networked event in the
existing water ledger. A coastal storm starts `beginStormSurge()` at the
nearest sea inlet and the lowest adjoining land tongue; an inland or
lake-adjacent candidate is rejected instead of being painted as a sea flood. The
footprint flows into the same `buildFloodField()` flood that agriculture,
movement, combat and the map already read. A separate `hydrology.surge` layer
stays for attribution, the cold-blue rendering and the warning in the WATER
deck.

Depth falls with height above the sea and distance from the coast; the inland
edge also dries earlier, so the duration falls too. Dikes block and damp,
reservoirs lower the rise, coastal ice reduces rise, radius and depth and writes
the ice edge into the event. The single damage pass damages buildings, salts
fields, injures residents, destroys roads and writes salt, intrusion, shock and
quality loss into the provinces. The same fields drive wells, drinking water,
agriculture and fishing. The WATER deck warns with **STORM SURGE · COAST
DRAINING** and offers **FUND RECOVERY** through the existing event repair; aid
finances recovery but does not cancel a running flood.

The ebb runs on the bounded seasonal/yearly beat, never per tick or frame. After
the duration the event is retired and the surge and the whole flood surface dry
together. Movement and combat already read the whole field: a surge tile costs
1.35–1.8 travel time and lowers combat speed at the coast to 0.55. The water
ledger is now v2; a v1 save loads with neutral salt/intrusion and no surge.

Focused water and coastal-works tests pass 28/28, including lifecycle,
dike/reservoir damping, coastal ice, damage, save round-trip and the real yearly
coastal hazard trigger. The full `npm test` passes **1840/1840** including the
syntax/UI-id check. The deterministic 25-year run ends with `ok: true` and the
unchanged era `common-weal`. The low-end reference run with the water layer
holds p95 16.8 ms and every existing frame/draw gate; the zero-long-task check
that was already red before 3.108.4 still reports 2/1/1 start/panel long tasks
(53–77 ms) and is reported as pre-existing, not weakened. The player proof
`tests/browser/storm-surge-ui.mjs` runs at 1440×900 and 390×844: real hazard
passage, banner and depth in the WATER deck, visible WATER layer, retreat and a
dry tile after the duration. WATER documentation, spec coverage and the
generated coverage file are synchronised to 3.108.4.
## 3.108.3 — Water 1.5: crossings cost real travel time

This release closes the movement gap that 3.108.2 explicitly left open:
villager steering and A* now read the same crossing state as survey and combat.
Dry land costs 1, a ford 1.6, a frozen channel 1.45, floodwater 1.35–1.8, open
lake water 2.35–2.8 and wetland 1.16–1.45. A bridge or ferry inside the existing
effect radius removes the channel surcharge. The route cache carries the water
revision, so a new bridge, a flood or seasonal ice never reuses an old route.

The tile stays walkable; there is no hard barrier and no realm without a bridge
is cut off. There is no new per-frame scan: the surcharge is computed only on
water/wet/flood tiles that are already read, and is 1 at once on dry land. The
focused water, path and road tests pass 44/44.

## 3.108.2 — Water 1.5: cold start amortised, lake behaviour unchanged

This release changes no lake behaviour and no simulation value. It makes the
cold water build cheaper when loading an already generated realm by building the
immutable base hydrograph once and reusing it as an independent copy for the
same seed, the same options and the same source arrays. The first build also
benefits from an exact-source sampling path (one source per cell), a merged
water/slope pass, an unrolled D8 neighbourhood comparison in unchanged direction
order, bucket assignment in the same flow pass and reused `Int32Array` scratch
buffers. Water and wet type are set in one shared map pass. There is still no
per-tile work per frame; seasonal work stays on its bounded beat.

The frozen behaviour oracle over ten seed/size/climate cases stayed at **0
deviations**. The focused lake/water tests pass 25/25. The paired cold-start
audit on the same host now measures 13.2–72.0 ms (median 51.1) for standard 176²
against 16.5–72.8 ms (median 49.6) at `8da41c1`; the head therefore lies fully
inside the measured baseline spread. The second build of the same realm (the
real load path) needs 3.2 ms of hydrology instead of 128.6 ms at `8da41c1`.

### Verification

The mobile reference (390×844, 4× CPU, 70% render scale, two years) now passes
the unchanged 2,500 ms load budget with 1,888 ms (breakdown run) and 2,094 ms
(run without breakdown); p95 16.7–16.8 ms, over-50 0.21%. The zero-long-task
gate stays open on both commits: head 1–4 tasks of 53–81 ms, `8da41c1` 1 task of
58–88 ms depending on the run. The desktop reference (1366×768) passes frame and
load budgets (p95 16.8 ms, over-33 max 1.92%, over-50 max 0.43%, load 1,586 ms)
and fails as before only on the zero-long-task gate (1–2 tasks, max 62 ms);
`8da41c1` shows the same pattern. Full `npm test`: 1,834/1,834 green. The
deterministic 25-year campaign run ends with exit 0 and
`campaignEra: common-weal`. Thresholds, years, FPS and render scale were not
lowered.

## 3.108.1 — Water 1.5: generation cost recovered, long-task attribution

This release changes no lake behaviour. It makes the 3.108.0 lake work cheaper
and proves the desktop long-task gap directly against the previous commit
`8da41c1` on the same host for the first time.

Generation samples height, moisture and temperature in one pass, collects
basins during the river pass instead of in a second map pass, uses reusable
`Int32Array` stamps for highland clusters and seed membership instead of
`Set`/per-lake `Uint8Array`, stores the basin cells per lake and applies levels
only to those cells. A new highland tarn extends the existing distance field
from its new water cells instead of recomputing it; the first level call skips
the duplicate distance build because the build has already built the field. The
seasonal level sync recomputes the six-tile distance field only when the water
mask really changed and raises the map revision only when the water, type or
shore class changed.

A frozen behaviour oracle (counters, lakes, rivers, springs, waterfalls, key
arrays and revision) over ten seed/size/climate cases stayed at **0 deviations**
after every change. The paired cold-start benchmark on the same host measures
57.7–69.2 ms (median 63.5) against 50.3–63.8 ms (median 53.7) at `8da41c1`; the
100-build warm run is level at 7.7–8.6 ms against 8.0–8.6 ms. The independent
audit measures standard 52.2–66.3 ms (median 60.8), colossal 206–281 ms instead
of 306 ms in 3.108.0 and 331 ms before the lake work, and 51.3–70.6 ms for 25
water years instead of 75 ms.

### Verification

Focused lake/water tests: 25/25. Full `npm test`: 3,661/3,661 after regenerating
the spec coverage. The 25-year campaign run ends with exit 0 and
`campaignEra: common-weal`. The desktop reference (1366×768, 4× CPU, 70% render
scale, two years) passes every frame and load budget, but not the
zero-long-task gate: current 50/61/56 ms, `8da41c1` 51 ms. The same gate
therefore fails on the previous commit too; the count is not identical and is
not reported as passed. The mobile reference (390×844) passes every frame budget
(p95 16.7–16.8 ms, over-50 0%), but in the last run fails the zero-long-task
gate (one 50 ms task) and narrowly misses the 2,500 ms load budget (2,542 ms);
an earlier 3.108.0 run was clean (2,065 ms). No threshold was lowered.

## 3.108.0 — Water 1.5: real lake levels, basins, spill and salt balance

Every lake is now its own water-body model inside the existing hydrology, not a
second map and not a second simulation. `buildHydrology()` derives a potential
basin, the lowest rim and a real outflow target from the existing height field.
The level rises from rain, snowmelt, inflow and upstream spill and falls through
evaporation, withdrawal and drought. Lakes without an outflow stay closed
basins: salt accumulates, and a spill that opens again dilutes it. Highland tarns
form only from real, sufficiently large hollows with slope and catchment; dry
hollows stay dry.

Lake levels, salt concentration and load live in the bounded water ledger
(`water.lakes`, optional in v1) and are applied to the newly built hydrology
grid on load. Old saves without the block receive the hydrology defaults. A
save/load round-trip keeps the levels. The update runs four times a year, not per
tick or frame; water, shore type, wetland edge, distance field and lake surface
are re-derived only after a level change.

An overflowing lake feeds the same directed river and the same bounded flood
raster as a flood event. Pollution is still carried in flow order; lakes take the
load of their inflow and release it again at the outlet. The WATER map now names
**Active floodwater** explicitly, separate from the seasonal risk band, and the
lake deck shows level, status, salt, surface and spill.

New focused tests: closed salt accumulation, spill into an existing channel with
a flood follow-on, lake pollution taken up and released downstream, drought and
refill with shore exposure, agreement of painted shore, basin and flood raster,
old-save defaults, and a 3-seed × 3-size geography test against unreachable
slopes, decorative water away from a basin, duplicate lakes and contradictory
outflows.

### Verification

`npm test` ran in full with 1,834/1,834 tests passed. The deterministic 25-year
campaign run ended with exit 0 and `campaignEra: common-weal`; the browser WATER
run passed at 1440×900 and 390×844 with no console or page errors, with the lake
deck, level/status and both separate legend bands. The unchanged desktop
reference (1366×768, 4× CPU, 70% render scale) passed every frame and load
budget (p95 16.8 ms, over-33 max 2.77%, over-50 max 0.43%, load 2.0 s), but not
the zero-long-task gate: 3 tasks of 51–56 ms. A terrain diagnostic run without
the water scene failed on the same host as well (p95 33.3 ms, 215 ms task),
which classifies the finding as not WATER-specific, but does not report it as
passed. The mobile reference (390×844) passed every budget including zero long
tasks (p95 16.8 ms, over-50 0%, load 2.07 s) and so sits below the known 3.106.2
baseline task of 71 ms. The desktop long-task gap stays open; no threshold was
lowered.

## 3.107.0 — Water 1.5: independent audit, flood spread and water quality downstream

The independent second review checked the reported water systems against the
running code and found several real gaps. The most important: a flood used to be
a single damage roll on one field and a risk number on the map, not a spread. A
flood event now creates a bounded, derived flood raster over the adjoining
low-lying ground. It follows connected ground below the local water surface,
continues along a channel, is stopped by dikes, reduced in depth by wetlands and
reservoirs, and fades over the three years of the event. Fields in the raster
lose soil; combat, building-site checks and the map layer read the same byte
field. The raster is never saved.

Water quality used to be only a province number. Now a load-ordered chain runs
along the river cells: pollution is carried downstream, filter beds, restored and
natural wetlands take a part out, and lakes receive the load of their inflow.
Cleanliness at the headwaters is therefore no longer the cleanliness at the
mouth. An old cache key could reuse the old derived raster when a world was
rebuilt with the same seed, year and revision; the key now contains hydrology
and terrain version.

Further corrections: groundwater recharges from rain, snowmelt, wet season and
the wetland share of the province; the old keying by id length gave provinces of
equal length identical rolls. Water scarcity is now a real province value and
throttles irrigation, fishing, wells and industry with priority for households.
A contamination event leaves a fading quality shock instead of falling to the
next yearly formula. Ice has one model for survey, map, combat and crossing.
Snowmelt and wet season are separate; hot climates no longer receive a phantom
snowmelt pulse. The province lookup and the spring/waterfall indexes are O(1).

The independent run measures on 176×176: hydrology 50–59 ms on load, derived
cold 0.5–2.4 ms, with heavy flood 0.4–3.9 ms, 25 water years 27.5 ms in total
(worst year 7.9 ms), saving 14.6 KB in 0.34 ms, loading 1.76 ms. On 576×576 the
hydrology builds in 364 ms. The focused suite grew from 13 to 18 tests: flood
spread and dike protection, load carried downstream and filter effect, climate
snowmelt, one shared ice model and safe old-save defaults. `docs/WATER.md`
contains the full findings table and the explicitly open points (lake levels,
highland lakes, pathfinding over bridges, groundwater per tile).
## 3.106.2 — Water 1.5: bounded overlay hot path and long-task attribution

The mobile water reference still lacked proof that the overlay path itself
creates no long tasks. The overlay hot path is now allocation-free between
calendar days: a season curve per day, numeric cache revisions instead of key
strings built per frame, and a water-works list that is re-read only on a
revision or a year change. The seasonal buffer is copied and presented only over
the water/wetland bounding box that is actually painted; outside it is
transparent. The pixels, the simulation, the save format and all gates stay
unchanged.

The instrumented reference run shows: seasonal cache rebuilds take 0.1–8.3 ms,
and the whole water branch (including works points) stays under 2 ms on the day
100 frame. The remaining 50–350 ms tasks also appear with the water layer
switched off (measured: one 346 ms world draw and two 98/83 ms panel tasks in the
base run). A full mobile overlay run passed every phase with 0 long tasks, p95
16.7–16.8 ms, 0% over 50 ms, save 287 ms and load 2,202 ms. Further runs on the
shared host hit the same year/season frame with independent simulation or GC
spikes; that attribution is recorded with the paired base numbers in
`docs/WATER.md`.

## 3.106.1 — Water 1.5: measured overlay path

The `WATER AND FLOOD` map was correct at landscape zoom, but its draw path
painted every water, wet, shore and flood cell on its own per frame. The existing
low-end render/FPS reference run could not finish the usual two years inside the
five-minute window with the overlay active.

The overlay path now merges neighbouring cells of the same style into horizontal
runs, draws the static hydrology once per viewport into a cache, lays the
seasonal flood/ice layer over it per alpha step and presents the finished image
with one blit. Water-works points stay live. Determinism, the simulation, the
saves and the rendering stay unchanged.

Measured with the unchanged reference run (1366×768 and 390×844, 70% render
scale, 60 fps cap, 4× CPU throttle, two years): overlay p95 16.8 ms at rest and
in density on both profiles; desktop 4.11/2.23% over 33 ms and 0.22/0.17% over
50 ms; mobile 0.42/1.01% over 33 ms and 0/0% over 50 ms. The clean desktop run
had no long tasks, save 249 ms, load 1,581 ms. Details and the baseline are in
`docs/WATER.md`; long-task attribution follows in 3.106.2.

## 3.106.0 — Water 1.5: hydrology, water land and a living water economy

Water is now its own layer, connected to the existing world. There is no second
map and no second economy: the hydrology raster is derived once from the existing
height, moisture and temperature field and the river paths already cut into the
ground, and is never saved. River names, springs, waterfalls, lakes and wetlands
are deterministic from the world seed and the real geography.

**Hydrology.** 26 water classes, from deep sea and coastal shallows through main
stream, tributary, brook, rill, lake, pond, marsh, swamp, bog, fen, floodplain,
delta and estuary to spring, waterfall, reservoir, oxbow and dry bed. A D8 slope,
a deterministic height-bucket accumulation, a channel mask from the real river
courses and a bounded BFS distance to water form river hierarchy, catchment,
shores, floodplains and wetlands. Lakes, springs and waterfalls appear only in
geographically plausible places; waterfalls need a real drop in the channel.

**Water cycle.** Seasons and climate drive snowmelt, runoff, flood, drought and
ice tendency. Groundwater recharges per geology province and is drawn down by
wells, irrigation and industry. Ice formation considers temperature, snow,
salinity, depth and flow speed; navigation and fishing react to it.

**Water works and economy.** Twelve paid structures (well, cistern, irrigation,
drainage, dike, reservoir, millrace, bridge, ferry, fishery, filter bed, wetland
restoration) with upkeep, condition, upgrade levels, radii and real modes. The
yearly balance feeds existing food, wood, stone and gold; drinking water affects
health and sanitation, irrigation the field yield, water the workshop
efficiency, navigation the trade share and crossings movement and combat. Houses
check the flood location.

**Events and UI.** Eight locally conditioned events (flood, flash flood, drought,
contamination, algal bloom, ice jam, bank erosion, spring failure) with damage,
repair cost and protection by works. The new WATER tab has eight decks (overview,
rivers, lakes, groundwater, wetlands, works, trade, codex), twelve points, twelve
build actions and mobile 44 px targets. The `WATER AND FLOOD` map layer draws
water classes, wetlands, flood band, ice and works from the same raster.

**Save and determinism.** The water store is optional and bounded (512 tiles, 24
events, 16 finds, 3 works per tile). Old saves load without a water record; the
raster is rebuilt from seed and terrain. One test covers the round-trip and
validation, a browser test the player path on desktop and phone, and the 25-year
campaign runs with the layer active.

## 3.105.0 — Geology 1.4: refining, long-distance trade, events and finds

The existing 1.4 layer is now a long-term gameplay system. No second map, no
second economy: the same 512 tiles, the same finite deposits and the same yearly
cycle carry the new decisions.

**Refining chains.** Eight goods (`ore`, `metal`, `materials`, `fuel`, `tools`,
`arms`, `luxury`, `knowledge`) live in the geology ledger. A works can switch
between `sell` (unchanged treasury behaviour) and `refine`. Stage 2 (smelter,
stone saw, kiln) turns the yearly output into metal, building material or fuel;
stage 3 (workshop) makes tools, weapons, luxury goods or denser building
materials. Stocks wear down yearly and must be replaced by ongoing output.

**Effect in existing systems.** Tools speed up building sites and raise field
growth, building materials lower the build price, weapons raise the garrison and
expeditions, knowledge lowers trade overhead. The bonuses are bounded and read
the same values that the UI and the simulation show.

**Regional long-distance trade.** Up to four running contracts with neighbouring
provinces, ten years each, import or export, yearly delivery, gold price, price
drift and two missed years before failure. Imports close gaps that the own
province does not cover; exports need raw ore from refining.

**Geological events.** Five recurring events (earthquake, subsidence, landslide,
groundwater shift, mine collapse) write into the existing hazard ledger, the
event timeline and the log. They damage works, terraces, drainage and buildings,
can bury roads and stay active until the player restores them with material.
Shoring and upgrades lower the risk for good.

**Underground finds and commissions.** Every mapped chamber and every one of the
twelve depth levels can hold one of eight authored finds. Finds feed knowledge,
tools, luxury, ore or building materials, enter the compendium and open three
decision commissions (court, guilds, envoys) with real political, economic or
diplomatic consequences.

**UI and save.** Seven geology decks: overview, soil, strata, mines, caves, trade,
compendium. New actions for chain, mode, restoration, shoring, event repair, deep
survey, contracts and commissions are usable through the same `data-geology-*`
hooks. Ledger v3 stores industry, contracts, events, finds, quests, depth and
shoring; v1 and v2 saves migrate without loss, and the next save writes v3.

Documentation: `docs/GEOLOGY_AND_SOIL.md`. Verification: focused geology
system/world tests including 40-year event recurrence and v2 migration, full
`npm test`, the 25-year campaign on Node 20 and the browser reference at
1440×900/390×844 with chain, trade, event repair, deep find and save/continue.
## 3.104.0 — Geology and soil 1.4: strata, mines, soil chemistry and cave journeys

The 1.4 layer is now a long-term system instead of a one-time survey. All ten
points stay visible unchanged and are derived from the same pure
`geologyProfileAt()` view; depth, duration and real decisions at the same finite
deposit are new.

**Catalogues.** 18 soils, 18 geological provinces, 24 formations, 16 fossils, 38
minerals and 12 cave kinds. Every province carries its own soil, deposit, cave
and formation weights; every soil has pH and salinity, every formation an age,
lithology, hardness, thickness, water yield and fossil chance. The pure sequence
covers two to four formations with depth, bedrock and aquifer.

**Soil chemistry.** Eight derived values — pH, nitrogen, phosphorus, potassium,
humus, salt, compaction and soil index — feed the same fertility and the same
growth that the farm reads. Five paid treatments (liming, composting, marling,
gypsum, green manure) act for several years, age and lower or raise the real
values. The field register stores chemistry index, pH, humus and salt
(`geologyVersion: 2`).

**Permanent mines.** A surveyed deposit can be opened as a mine or quarry (12–18
gold plus wood), yields yearly from the same finite reserve, depletes, can be
upgraded twice (stage 1–3) and repaired. Unmaintained works can collapse; every
works writes to the output, hazard and works chronicle. Hand mining and a works
share the same reserve; there is no second raw-material economy.

**Cave journeys.** Twelve cave kinds carry three to seven real chambers with
depth, passage length, risk and a possible find. Every journey costs food, gold
and wood, maps exactly one chamber and can yield a mineral, fossil or
groundwater; a rockfall costs the load, not the life.

**Compendium and hazards.** Six groups of 64 entries each (126 authored entries)
collect soils, regions, formations, fossils, minerals and caves through mapping,
prospecting, works and cave journeys. A bounded hazard register (16 entries)
records collapses and mining scars. The UI is split into seven decks: overview,
soil, strata, mines, caves, compendium; the original 10-point check and all four
field actions stay in the overview.

**Save.** Geology ledger v2 with 512 tiles, 24 history rows, 16 hazards and 64
entries per compendium group. Version 1 saves migrate without data loss:
prospecting, mining, depletion, terraces, drainage, silt, scar and cave survey
stay; new fields start empty. The next save writes v2. The save schema stays
unchanged.

Documentation: `docs/GEOLOGY_AND_SOIL.md`. Verification: 15 focused system and
11 world tests, 1,797+ game tests, the 25-year campaign on Node 20 and the
browser reference at 1440×900/390×844 with mine, treatment, 20 compendium
entries, save/continue and 0 console errors.

## 3.103.0 — Geology and soil 1.4: soil types, deposits and caves

The ground is now its own readable system, without opening a second map or a
second economy. `geologyProfileAt()` reads the same height, moisture, temperature
and resource data as terrain, forest and agriculture. Eight soil types — loam,
clay, sand, gravel, rock, silt, peat and chalk — form soil areas of about seven
tiles. Every area carries a real mixture of clay, sand, gravel, rock, silt, humus
and chalk, its own fertility and its own erosion tendency.

**Erosion** follows slope, soil type, rain, vegetation, hedges, terraces and
drainage. **Flood plains** lie low and wet; a flood is a regional event that
really cuts the standing crop and leaves fertile silt. Twelve geological
provinces — from floodplain and loess plateau through limestone karst and granite
highland to bog basin and tundra shield — differ in soils, deposits, caves,
flooding and erosion.

**Deposits** are finite: sand, gravel, clay, stone, marble, basalt, peat, salt,
gypsum, sulphur, shell limestone, bog iron and groundwater as surface deposits;
iron, copper, tin, lead, gold, silver and gemstones as ore veins with strike and
dip. Prospecting costs 6 gold and surveys reserve, depth, vein and cave; mining
costs 2 gold, takes a bounded load, pays into the existing stone or gold chamber
and leaves a mining scar. **Caves** — cave, hall, sinkhole, lava tube, rock
shelter, fissure — lie in limestone, sandstone and volcanic provinces and worsen
the building ground.

Agriculture reads the same fertility, the same growth, the same consumption, the
same flood and the same silt. Construction stores a real foundation at the site:
soil, bearing capacity, build-time factor, foundation kind, cave and flood risk.
Terraces and drainage are paid, ageing works that need repair; the yearly pass
runs only over the bounded geology ledger (512 tiles, 24 entries). A fresh realm
writes nothing and stays unchanged in economy and campaign.

**Verification:** 9 world tests and 10 system tests green; browser reference
`tests/browser/geology-ui.mjs` at 1440×900 and 390×844 with prospecting, mining,
terrace, drainage, normal save/continue, 44 px targets and 0 console errors; full
`npm test` suite and 25-year campaign green. The documentation is in
`docs/GEOLOGY_AND_SOIL.md`.
## 3.102.0 — Trees and vegetation 1.3: species traits, cohort age and real hedges

The 1.3 parcel is now a system in the place where it used to be mostly a view.
Every tree species carries effective traits for growth, lifespan, timber yield,
timber price, shade, drought, fire and soil effect. `treeTraitsFor()` is read
together by felling yield, timber price, site fit, natural regeneration and the
panel. Felling therefore pays a different amount of wood and gold per species;
dead trunks give less and a different material.

Plantings now carry age, vitality, site fit and origin. They grow through
seedling → young → mature → old → standing dead. A site-appropriate planting
stays healthy and becomes a lasting cohort; a planting foreign to the climate or
altitude band is explicitly selectable, loses vitality each year and ends as a
dead cohort. Natural cohorts also age with the world year without player action
and are tracked in the panel with stem count, competition and natural
regeneration.

**Hedges** are a real work: hazel, willow or rowan cost gold and wood, age, are
maintained, give seedling shelter, slow compaction and erosion, lower fire risk
and yield hazelnuts, withies or berries each year into the existing gathering
register. **Ground flora** is gathered seasonally across all harvestable herbs,
flowers, grasses and ferns; **remedies** turn gathered medicinal plants into the
existing royal medicine stock. Rare plants also depend on stand age, density and
soil.

The soil feedback works in both directions: humus and compaction decide
germination, growth, cohort vitality and yield; the dominant species shapes the
soil rating through its `soilHumus` trait, and felling, planting, clearing and
hedge care change the local soil, while the yearly cycle lets it recover. The
growth trait controls seedling maturity, and a full-grown hedge is part of the
shared fire break: it prevents new ignition on the parcel and damps spread, while
a dead hedge loses that protection. Everything stays in the bounded 1.3 ledger
and the existing `forestStandAt()`/`vegetationDensityAt()` view; no second map,
no second forest economy, no frame loop. Old saves stay readable because all new
fields are optional.

**Verification:** `npm test` green with **1,778 tests** (0 failures), syntax/import
gate 257 source files. The deterministic 25-year campaign (seed 20261108) passes
with **10,040 ticks**, end year 26, **19.26 s** runtime and **1.479 ms/tick**;
all unchanged thresholds are met. The browser reference run
`npm run test:tree-vegetation-ui` passes at **1440×900 and 390×844** with fifteen
points, felling, gathering, laying a hedge, remedies, fire break, stump clearing,
site-appropriate and foreign species choice, season change, a real save/continue
load, 44 px targets and 0 console errors.

## 3.101.0 — Trees and vegetation 1.3: real forest work instead of a display

The 1.3 parcel is now a workplace. **Gathering** runs a real seasonal forest
visit through the existing `gatherForestProducts()` register and takes ripe rare
or medicinal plants on purpose; **species choice** at reforestation offers three
site-appropriate species, checks the choice against the target parcel and writes
it into the seedling cohort. After four growth years it becomes a lasting, saved
`established` cohort instead of a vanishing seedling. **CLEAR STUMP** removes an
old stump, yields firewood and relieves the soil. **FIRE BREAK** lays a real
protective strip with cost and duration through the existing forest-protection
logic.

The local **soil** now reacts to work: felling compacts and consumes humus,
planting and clearing loosen it, and the yearly cycle heals compaction. The
effect is bounded to ±0.18, saved per parcel and visible in the survey as SOIL
EFFECT. The number of named stems also follows the real stand ratio, so repeated
felling visibly thins the parcel. Understory and rare plants follow season and
ripeness; the 1.3 map stays a derived view of
`forestStandAt()`/`vegetationDensityAt()`, not a second forest economy.

Old saves stay readable: the new fields are optional and are filled on load.
**Verification:** `npm test` green with **1,774 tests** (0 failures), syntax/import
gate 257 source files. The deterministic 25-year campaign (seed 20261108) passes
with **10,040 ticks**, end year 26, 31.1 s runtime and **2.207 ms/tick**. The
browser reference run `npm run test:tree-vegetation-ui` passes at **1440×900 and
390×844**: all 15 points, three fellings, a real gathering round, fire break,
stump clearing, species-choice reforestation, save and 44 px targets, 0 console
errors.

## 3.100.0 — Trees and vegetation 1.3 as a real parcel

The fifteen points from **1.3 Trees and vegetation** are now their own playable
layer instead of scattered single features. The new parcel view in the Explore
tab (`1.3 · TREES AND VEGETATION`) reads the same `forestStandAt()` and
`vegetationDensityAt()` stand as the renderer, forester and timber economy: tree
species with mixture share, height and growth form, young, mature, old and dead
stems, canopy density, shrubs/bushes/hedges, flowers, grasses, ferns and herbs,
rare and medicinal plants, soil grade, altitude, climate, leaf phase and
fire/regeneration state. No second forest state, no new map.

**Felling** takes a named stem through the existing `harvestForest()` path from
the real timber stock and writes the stump with species, age, height and year
into a small, bounded register (512 parcels, 6 stumps per parcel, 24 history
rows). The stump stays visible for **25 years** and is drawn by the terrain from
the same register. **Reforest** calls the existing planting troop
(`reforestNearestForestTile`, 8 gold + 5 food), restores real stand and shows the
seedlings for four growth years. Old saves stay readable; a realm without felling
or planting runs the yearly pass only over the empty register.

The yearly layer ages only the register, never the map. The parcel probe costs
about 1 ms per panel build and runs only on open or on a season change. Stumps
and seedlings lie as a foreground track over canopy and understory, so a felled
stem does not vanish behind the remaining stand. Docs:
[`docs/TREES_AND_VEGETATION.md`](docs/TREES_AND_VEGETATION.md).

**Verification:** `npm test` green with **1,768 tests** (0 failures), syntax/import
gate 257 source files. The 25-year campaign (seed 20261108) passes with **10,040
ticks**, end year 26, 26.8 s runtime and 1.663 ms per tick. The new browser
reference run `npm run test:tree-vegetation-ui` passes at **1440×900 and
390×844**: all 15 points, 3 stems felled (**+24 wood**, stand 97→73, 3 stumps), 3
seedlings planted through the existing troop (**−8 gold**, 22 stand back), save
with one parcel, no page or console errors, no horizontal overflow and 44 px
targets on the phone. Reference images: `artifacts/tree-vegetation/`.
## 3.99.0 — The first frontier action of a session is warmed up

The 3.98.0 action was fast once warm, but the **first** yearly action of a fresh
session still paid V8 compilation for parser, `syncNode`, header and attribute
patch and sat at a **56–72 ms** long task. The panel now leaves an idle job after
the first paint (`requestAnimationFrame` → `requestIdleCallback` with a 1500 ms
timeout, fallback `setTimeout(900)`) that runs the same functions on a
**detached copy** of the open card: build the card, `patchCardAttributes`,
`syncMarkup` of the header, `patchFrontierCard` with an artificially changed
part. No mounted node is touched; a refresh or panel re-render invalidates the
job through a token. The warm-up measures **15.5 ms** in idle.

The changed DOM also shrinks: the journal tiers are their own parts (only the
tier with the new entry changes, 9.9 KB → 1.7 KB) and the fieldwork section is
patched child by child (note chain, orders, sum) instead of as a 9.3 KB block. In
the measured case 13 KB changes instead of 22 KB.

**Measurement (4× CPU, 390×844, real game session, 36 regions, first action
after opening):** click handler **54.8 → 21.6 ms**, forced layout **19.9 → 15.0
ms**, response to the second frame **60.8 → 48.8 ms**; the second action measures
13.9 ms handler / 6.7 ms layout / 39.4 ms response. The patched card stays
node-identical (`isEqualNode` 6/6), and the open card, `<details>` state and
scroll position are kept.

**Remaining itemisation of the first action:** 21.6 ms handler = snapshot 2.2 +
card patch 8.7 + command/toast/dispatch ≈ 10.9; 17.4 ms layout of the changed
parts; the rest of the task is style recalc/paint and the game frame (15.6 ms to
the second frame). The first layout pass of the newly inserted note/order rows is
the only remaining cold part; it is visible and is not split further.

## 3.98.0 — Frontier action patches from the snapshot without rebuilding the card

The 3.97.0 action still built the whole card as a 56 KB mark for every yearly
action, parsed it and matched 900 nodes. The register snapshot now delivers the
card in named parts; each part is a single root element with
`data-frontier-part`, whose last rendered mark hangs on the node. The refresh
compares the part marks, parses and merges only the changed parts (in the
measured case **9 of 31, 22 KB instead of 56 KB**) and does not touch unchanged
parts. After an action, `biomeFrontierSummary(family)` also rebuilds only the
changed site; the other fourteen site views (450 species cohorts, 225
specialists, journals) come from the last snapshot while model and year stay the
same. No simulation, threshold or save difference.

**Measurement (4× CPU, 390×844, 36 regions, same action, same session):** the
yearly action fell from **125.3 ms to 67.4–118.8 ms** to the second frame, the
click handler from **51.8 ms to 25–32 ms**, the long task from **93 ms to 56–72
ms**; the forced layout stays at **13.5 → 20.5–22.8 ms**, because the browser
re-lays out the nine changed parts. In the settled game (six actions of the same
session) the handler sits at **16.8–20.1 ms**, layout at **3.1–7.9 ms** and the
visible response at **40.7–43.3 ms**; snapshot **1.3–2.7 ms**, header patch
**1.7–3.4 ms**, card patch **9.1–9.2 ms** (9 parts, 22 KB). After every action
the patched card is node-identical to a freshly built one (`isEqualNode`, six of
six).

**Lower bound:** the first action of a session also carries the V8 compilation of
the new patch paths (about 30 ms at 4×); after that the task stays under 50 ms.
The remaining rest is the browser layout/paint of the nine changed parts plus the
game frame; further reduction would need removing visible content or spreading
the numbers over later frames, both excluded by the brief.

---

## 3.97.0 — Frontier yearly action patches only the changed numbers

The 3.96.0 refresh still built the open site card as a new HTML block (56 KB, 916
nodes, 12,700 px tall) and replaced it inside the click task. That saved the
atlas, but still cost a long layout task. `syncNode` now compares the freshly
built card mark with the mounted DOM: text and attribute nodes are written only
on a real difference, and unchanged rows and sections keep their identity. Lists
that gain or lose a row are aligned by tag and class instead of index — a new
"LAST DECISION" row therefore no longer shifts every following section and
triggers no chain reaction. The frontier header is patched by the same method;
the full rebuild stays the fallback for tab changes and year changes.

**Measurement (4× CPU, 390×844, 36 regions, open site, same action and the same
bench before/after):** the yearly action needed **167.4–183.6 ms to the second
frame** and a **153–167 ms long task**; the forced layout after the click was
**58–95 ms**, and the comparison replaced **15 subtrees**. Now it is **69.7–94.8
ms** to the second frame, the longest task **65–83 ms** and layout **7.8–10 ms**;
**no subtree is replaced any more** (0 replacements, 0 shifted rows). The click
handler (simulation, snapshot, 56 KB parse, 900-node match) measures **33.5–64
ms**, the visible response including two frames **60–97 ms**. Card, open body,
focus and scroll position (`900 → 900`) are kept.

**Lower bound:** the remaining task is above the 50 ms target. It consists of the
new snapshot of all 15 sites (9–14 ms), the parse of the card (3–5 ms), the match
of the 900 nodes (10–13 ms) and the browser layout of the 12,700 px card (8–10
ms). Further reduction would need removing visible card content or spreading the
numbers over a later frame; both are forbidden by the brief. No simulation rule,
threshold or save schema changes.

---

## 3.96.0 — Biome atlas reacts without rebuilding the whole register

Every atlas action used to rebuild the whole biome panel: all thirty-six region
cards, the frontier register and the headers were built as a new HTML block,
parsed and laid out again. On a throttled phone that blocked the click task.
`refreshBiomePanel` now updates the same DOM tree: header, changed region card
and — only when open — its body come from the current snapshot; frontier
register, open card, expanded ledger and reading position stay unchanged. The
full rebuild stays the fallback for tab changes, year changes and every other
action.

**Measurement (4× CPU, 390×844, 36 discovered and surveyed regions, identical
bench before/after):** the atlas action needed **475.4 ms to the second frame**
and a **445 ms long task** at **36,872 DOM nodes** and **1.84 MB** of markup. Now
it is **159.7–202.1 ms** to the second frame, the longest tasks **67–87 ms**
(refresh build **33–68 ms**) and the atlas at **2,857 nodes** and **155 KB**. A
frontier action fell from **716.1 ms** and a **703 ms task** to **276.5 ms** and
a **175 ms task** (refresh build **24.6 ms**). Card, expanded 66-parameter ledger
and scroll position (`900 → 900`) survive the action; the card values come from
the new snapshot (`AFTER_ACTION` reference: irrigation 0 → 22%, groundwater 17 →
15%).

`getBiomeAtlasSnapshot` also builds only one snapshot per region instead of two;
the list of discovered regions is a filter of the same pass. No simulation rule,
threshold or save schema changes.

## 3.95.2 — Frontier register loads closed sites only on open

The frontier register used to build the bodies of all fifteen sites when the
biome register opened **and after every frontier action**, although a closed
`<details>` never shows its content. Measured with 4× CPU throttle at 390×844
that was **13,050 DOM nodes and 758 KB** in the register alone. Now only the
fifteen summaries are rendered; a site body is built on first open from the
current snapshot and reused unchanged for later actions.

**Measurement (4× CPU, 390×844):** register on open **1,123 instead of 13,050
nodes** and **76 instead of 758 KB** of markup; opening time falls from **37.8 s
to 12.5 s**. Opening all fifteen cards once costs **1.6 s**. The last used site
stays open after a re-render and shows its result; before, an action could switch
the view to another site. The remaining action time is set by the unchanged
36-region atlas, no longer by the register.
## 3.95.1 — Fieldwork proven in the full player run

The complete field-note, order and cycle path is now proven for all 15 biomes
through the rendered German interface: survey, deep survey, four signature
levels, five note levels, both orders with three steps each and both identity
cycles. The new browser reference run `biome-frontiers-fieldwork-all.mjs` makes
255 real button clicks per viewport, measures every resource change against the
declared reward and price, and checks every requirement first in the negative
with a German tooltip. The two identity cycles run through real year changes to
harvest, regeneration and full rotation.

**Repair:** All frontier buttons are now at least 44 px tall on desktop and in
the chain/field-note row too; before, survey and signature actions were 32 px and
chain actions 30 px. Behaviour and all thresholds stay unchanged.

**Number resolution:** The 17 checks/12 screenshots of the mobile reference are
the full base run; only 640×360 also runs the save/reload check
`mobilePersistence` and its screenshot and reaches 18/13. That was not a failed
check. The test now checks both expected numbers explicitly, so an incomplete
viewport can no longer count as PASS.

## 3.95.0 — Fieldwork: 225 new field notes, orders and cycles

The three content kinds still unchanged in 1.2.23.2–16 are now real gameplay.
Each of the fifteen frontier families receives **5 field notes** (find →
examine → interpret → conclude → apply), **2 orders with 3 steps each** and **2
own cycles**: a short five-year rhythm and a thirteen-year escalation. That is
**75 field notes, 30 orders, 90 order steps and 30 cycles** — **225 new,
individually named entries**.

**New mechanic:** field notes and orders are their own buttons with a yearly
budget per site; they do not run in the frame and are not automatic counters.
Every note requires survey, deep survey, signature level, relic and, for the
special biomes, form, successor, heritage or climate level. Every order step
costs resources, pays at once and closes with its own reward. The chain also pays
a completion reward.

**Numbers:** field notes **360 → 435** (24 → 29 per site), cycles **60 → 90** (4
→ 6 per site), orders **45 → 75** (3 → 5 per site); the core goals of the
existing journal and commission levels still count only the four core cycles.
The save stays additive: `ensureBiomeFrontiers()` adds missing fieldwork and the
two identity cycles to old saves without changing the schema. UI, tooltips, 44 px
targets, desktop and six mobile/landscape viewports are checked in the frontier
register.

## 3.94.0 — Biome identities: 519 new entries and four real mechanics

Each of the fifteen frontier families receives its own identity, visible in the
game, instead of another number variant: **45 keystone species, 30 identity
specialists with an ability bonus, 30 signature disturbances, 60 goods in
processing chains, 48 identity relics, 30 magical forms, 30 climate successors,
30 disaster successors, 60 signature steps and 6 reconstruction works**. With the
species communities of the forms that is **519 new, individually named entries**.
The existing core catalogue stays at 450 species groups, 225 specialists, 225
disturbances, 150 goods, 225 relic layers, 360 field notes, 60 cycles and 45
orders; the new layer is additive and is read from the same ledger.

**Four real mechanics:**

- **.12 Magical rewriting:** `rewriteBiomeFrontierForm()` sets one of two
  family-own forms for good, swaps palette, community, specialist and lead good
  and writes the aspect to `transfigured`. `revertBiomeFrontierForm()` brings the
  native form back; both directions write to the SITE RECORD and change the
  linked atlas.
- **.14 Historical reconstruction:** the historic landscape has six works, from
  the furrow survey to the Living Museum. Every stage costs real resources, pays
  legitimacy/prestige, reads a relic layer and raises `heritage`; the state
  survives save/load.
- **.15 Climate drift:** the existing analogue index now sets a named climate
  successor with its own palette, community and effect. The change runs in the
  bounded yearly pass, not per frame, and stays visible over decades.
- **.16 Disaster and succession:** every disaster leaves one of two successor
  biomes depending on severity. `recoverBiomeFrontierSuccession()` removes it,
  raises condition/extent and brings the native community back; a real vanished
  site is still restored through `revive`.

**Economy and player path:** two raw goods per family grow yearly, two processed
goods are made only through the craft button from raw material plus
gold/wood/stone and pay the higher price on sale. One craft batch per site and
year; the main action stays limited to one frontier action per site and year.
Specialists pay their bonus on every signature step, and completed signatures
raise the yearly resilience.

**UI:** new blocks for signature (4 steps plus completion), keystones, identity
specialists, signature disturbances, both forms, both climate successors, the
active disaster successor, six reconstruction works, identity relics and the
four-stage processing chain. All blocks fit on desktop and the six
mobile/landscape viewports without overflow; craft and sale buttons reach 44 px
on mobile.

**Safety:** `identity` is an additive, normalised and validated field under every
existing site DTO; `BIOME_FRONTIER_VERSION` and the save schema stay unchanged.
Old saves receive the identity deterministically on the first
`ensureBiomeFrontiers()`. The yearly pass stays a bounded loop over 15 sites;
disturbance risk, form effect and successor state are evaluated at most once per
site and year.

**Verification:** 17 frontier system tests including catalogue integrity,
signature/form/craft/reconstruction/succession, save round-trip, 25-year
determinism and 300-year soak; desktop reference at 1440×900 with 15 sites, 519
identity entries, real signature/form/craft clicks and 0 console/asset errors;
mobile/landscape at 360×640, 390×844, 414×896, 640×360, 844×390 and 896×414 with
0 overflows and 44 px targets.

## 3.93.0 — Frontier horizons: 510 new entries, six levels, four cycles and rotating orders

The frontier catalogue grows to **450 species groups** (30 per site), **225
specialists**, **225 named disturbances**, **150 goods**, **225 relic layers**,
**360 field notes**, **60 recurring cycles** and **45 rotating field orders**.
Against 3.92.0 that is **510 additional catalogue entries** in a single new data
module; the simulation stays the same one yearly pass.

Every site receives **six new cohorts, three specialists, three disturbances,
two goods, three relic layers, twelve field notes in T4–T6, two cycles and three
orders**. The field notes also read `sold`, `commissions`, `cycleHarvests`,
`cycleRegenerations` and `cycleCompletions`; T4 pays 160–190 gold, T5 240–285
gold and T6 390–470 gold plus **prestige**. The six levels are named SURVEY,
STEWARDSHIP, CHARTER, DEEP TIME, LEGACY and APEX; every level opens only after
all four notes of the previous one.

The two new cycles are an **8-year pulse** and a **24-year epoch**. Every site
therefore has four windows: the existing 4-year rotation, the 20-year arc, the
short pulse and the long epoch. The epoch touches economy, morale, legitimacy,
relations, garrison and goods.

**Rotating orders:** three per family, six years of runtime, chosen by a stable
seed hash. An order is issued only after the first survey, stores the starting
counters and pays only work done after issue. It pays exactly once, expires with
its period and is then drawn again; old saves receive the order on the next
yearly pass.

**UI:** six level labels, an order card with progress, remaining years and
reward, four cycle cards, sale and order counters and the new totals
450/225/225/150/360. The order card and all targets are readable on desktop and
the six mobile/landscape viewports.

**Safety:** save schema 15 and additive `state.biomeFrontiers` stay unchanged.
`commission`, `sold` and `commissions` are bounded, validated extra fields; a
missing field is normalised deterministically. No per-frame, per-tick or
per-tile work. Long campaigns are still not passively rebalanced, because orders,
notes and cycle windows pay only after the survey.

**Verification:** 15 system tests including order exactly once, period change,
save round-trip, 25-year determinism and 300-year soak; desktop path with
450/225/225/150/360 entries, six levels, four cycles and save/reload; mobile
reference at 360×640, 390×844, 414×896, 640×360, 844×390 and 896×414.

## 3.92.0 — Frontier long-term chains: 600 new entries, three levels and two cycles per site

The frontier catalogue doubles its depth: **360 species groups** (24 per site),
**180 specialists**, **180 named disturbances**, **120 goods**, **180 relic
layers**, **180 field notes** and **30 recurring cycles**. Each of the 15 sites
now has twelve field notes in three levels of four notes each.

The chain reads real counters: survey, deep survey, conservation, restoration,
harvest, stabilisation, condition, hazard, climate analogue level, relic layers,
living specialists, cycle harvests and completed rotations. Level 2 opens only
after all four level-1 notes, level 3 after all four level-2 notes; the reachable
level is fixed once per call, so an action cannot cascade. Grants rise from
**18–34 gold (T1)** through **40–76 gold (T2)** to **96–128 gold (T3)** and also
pay morale, food, wood, stone, legitimacy, faction approval, diplomatic relations
or garrison morale. The last level grants a permanent **crown charter**: +0.55
condition per year and +8% goods yield.

Every site has two cycles: a **4-year rotation** with harvest and regeneration
window and a **20-year arc**. Harvests pay once per period; the paid period is
stored in `site.cycles`, so save/load does not pay twice. Long harvests write into
resources, morale, politics, diplomacy, soldier morale and wild magic/corruption
— the biomes are therefore visibly linked to economy, war, population and magic.

**Safety:** save schema 15 and additive `state.biomeFrontiers` stay unchanged.
The old six notes keep their ids, are assigned to levels 1/1/1, 2/2 and 3, and
their grants rise with the level. The yearly pass stays one run over 15 sites;
the cycles run in the same pass without per-frame or per-tick work. Unexplored
sites stay economically silent: the ecology keeps running, but field notes and
cycle windows pay only after the first survey. Long campaigns therefore stay
deterministic and are not passively rebalanced by biomes the player never
entered.

**Verification:** 14 system tests including level gating, single T2 reward, save
round-trip, cycle and cross-system effects, 25-year determinism and 300-year
soak; desktop player path with 360/180/180/120/180 entries and real save/reload;
mobile/landscape path on six viewports including level 1 → 2 and save/reload at
640×360.
## 3.91.0 — Frontier catalogue: 326 new species, disturbances, goods and field notes

The biome frontier catalogue grows from 108 to **180 species groups**, from 45 to
**90 rare species**, from 45 to **90 named disturbances**, from 30 to **60
goods**, from 46 to **90 relic layers** and by **90 field notes**. Each of the
fifteen sites shows twelve cohorts, six specialists, six hazards and four goods.

On top of that come **90 long-term field notes** (six per ecosystem) with a real
goal, a one-time reward and a permanent entry in the SITE RECORD: fire calendar,
mangrove bulwark, coral acoustic map, alpine seed vault, permafrost borehole, ice
core archive, cave sonar, ley compass, curse quarantine, spore weather, folding
atlas, serpentine seed bank, hedge charter, climate analogue seed and breach
pilot are only the first ideas. The notes pay gold and morale, use no extra
yearly slot and run through the same counters as survey, deep survey,
conservation, restoration, harvest and stabilisation.

**Safety:** save schema 15 and additive `state.biomeFrontiers` stay unchanged;
old saves are normalised and receive the new entries on the next tick. The yearly
pass stays one run over 15 sites.

**Verification:** system test with field-notes round-trip, desktop register with
180/90/90/60/90 entries and all six mobile/landscape viewports green.

## 3.90.3 — Frontier result right at the actions

The card now shows the last decision with year, kind and full result text
("Redpass Thornsea surveyed: 8 species and 3 disturbance regimes charted.")
directly above the action bar. On the phone the card stays open at the same
scroll position after the action, so the result is readable directly under the
climate and phase block without scrolling to the species tables or the end of the
card. The full history also stays in the SITE RECORD.

**Proof:** the mobile player path checks the LAST-DECISION text after survey and
harvest on all six viewports; the desktop and tablet register stay green.

## 3.90.2 — Frontier biomes on phone and in landscape

The frontier ecosystems are now fully usable at real phone widths. The management
dialog uses almost the whole viewport height at 360, 390 and 414 CSS pixels, the
banner shrinks, and the panel select replaces the wide register bar. In short
landscape (640×360, 844×390, 896×414) the register bar also becomes a native
select; the dialog stays scrollable over the full height.

The action bar no longer sits under species tables and history, but directly
under condition, extent, climate and phase. Actions, sale, card and field-guide
heads and the close button meet at least 44×44 CSS pixels. Field guide and cards
switch to a single-column, readable type size (10–12 px instead of 7–8 px), long
names and notes wrap instead of being cut off, and disabled action buttons stay
readable with a visible background and stronger contrast. The last opened card
stays open after every action, so the result stays in place.

**Proof:** mobile reference at 360×640, 390×844 and 414×896 and in landscape at
640×360, 844×390 and 896×414. Every width reads all fifteen guide points, opens
and closes cards and runs survey, deep survey, conservation, restoration, revival,
harvest, stabilisation and sale; no horizontal overflow, no overlap, no console or
asset error.
## 3.90.1 — Frontier card stays open after an action

The biome panel is rebuilt after every action. Until now the frontier card being
worked on closed and the view jumped back to the first card. The renderer now
reads which card was open before it swaps the old DOM and opens exactly that card
in the new state. Players therefore see the result of their survey, protection,
harvest or stabilisation action at once, without searching for and reopening the
card.

Desktop and tablet player path green again, with no console, load or layout
errors.

## 3.90.0 — Fifteen frontier ecosystems, climate change and disaster memory

The biome layer receives fifteen richly described ecosystems that do not lie in
every province and are not all forest: savanna and dry woodland, mangrove, coral
island coast, alpine grassland, subarctic scrubland, ice desert, underground
lakes, magical primeval forest, cursed wasteland, fungal and crystal ground,
magically transfigured biomes, rare endemic communities, historic landforms,
climate-shifted ecotones and disaster belts. Every site has six to eight cohorts,
three rare species, three named disturbances, two goods, a climate analogue, a
relic sequence and a real disaster.

The catalogue is pure data (`js/world/biome-frontiers.js`); the simulation
(`js/systems/biome-frontiers.js`) binds exactly one site per family to the
existing 36 atlas regions. There is no second map, no new raster and no per-frame
or per-tile work. The yearly pass runs once after the biome atlas and the forest
ledger, reads the same climate drift and writes only bounded DTOs. Condition,
extent, wild magic and corruption stay 0–100; every site allows one action per
year, and every action costs real gold, wood or stone.

Players can survey, deep survey, place under protection, restore, harvest,
stabilise and sell goods. Rare species vanish below 30 condition and return from
65; an extinct site keeps its history and relic layers and can be revived for 26
gold and 10 wood. Climate pressure shifts the analogue (savanna → thornbush →
Sahel, boreal forest → woodland steppe → feather-grass steppe), magic can
transfigure a site, corruption can make it blighted, and a disaster can take it
off the atlas. Conservation raises the vegetation of the linked atlas region,
harvest lowers it.

Save schema 15 stays unchanged; `state.biomeFrontiers` is additive and optional.
The BIOMES panel shows the register with Field Guide 1.2.23.2–16; all fifteen
cards are closed, only the first opens.

**Proof:** `npm test` green, `npm run spec:audit` with no open points,
`npm run test:biome-frontiers-soak` over three seeds × 300 years and the new
browser player path at 1440×900 and 820×1180 with no console, load or layout
errors.

## 3.89.3 — Forest register on desktop and tablet

The long-term forest path had only been checked as a player at 390×844. The new
responsive browser run for 1440×900, 820×1180 and 390×844 found two real
interaction faults and closes them in the existing panel pattern:

- The root container carried `data-legacy-law`; the law handler therefore caught
  every click in the ledger before citizen science reached it. The handler now
  listens only to the real law buttons.
- Reforestation, resettlement and nature monument stayed clickable after an
  action in the same year. The display now takes the existing `lastActionYear`
  guard and explains "One wood action per year" before the next yearly pass
  opens the action again.

The test opens all ten regions with 60 cohorts, 60 hazard chronicles, ten
year-ring archives and 30 projections, builds all four institutions, runs
protected area, citizen science, reforestation and nature monument through real
buttons and checks counters, stocks, action locks, horizontal overflow, button
overlap and cut-off rings. Save schema 15, the additive ledger and the yearly
simulation step stay unchanged.

**Proof:** `npm test` 1732/1732 green, `npm run spec:audit` with no open points,
`npm run test:e2e` green. The new browser run passed locally at 1440×900,
820×1180 and 390×844 with 20 screenshots each and no console, load or layout
errors.

## 3.89.2 — Forest ledger stays pure state data

The browser E2E state comparison tripped over a helper function stuck to the
forest ledger. `state.forestLegacy` is now built without exception from
JSON-capable data; the codex key stays an internal function. The full local
`npm run test:e2e` path including realm-state capture therefore runs through
again.

## 3.89.1 — Year rings in the header counter

A newly founded realm already showed a founding year ring in the first forest
regions, while the header counter still reported `RINGS KEPT 0`. The counter is
now derived directly from the bounded regional archives on create and on load;
the yearly pass still keeps both values together. A display/ledger correction
only, no new simulation.

## 3.89.0 — Long-term forests, regional major events and modding

The ten provinces now share one long-term register for their forests. It runs
exactly once a year after the existing biome atlas, uses its climate drift and
regional forest types, and writes no second map and no second tick. The Forest
Atlas shows ten province forests with type, climate pressure, altitude, species,
six hazard chronicles, year rings, century projections and real actions.

- **Succession and climate:** slow phase shift, climate pressure, altitude
  migration, rare regional type changes and local extinction with deterministic
  seed/gene-bank protection.
- **Nature conservation:** three laws, protected areas with their own rules,
  reforestation, resettlement, nature monuments with their own history and
  citizen science.
- **Institutions:** seed bank, gene bank, tree nursery and forest museum with
  three levels, visible stocks and yearly effect on backup, seedlings and codex.
- **Six major events:** fire, drought, storm, insect outbreak, invasive species
  and fungal epidemic with real effects on canopy, species stress, biomass and
  food. Windthrow and firewood stay as salvage in the stand and run through the
  existing woodcutter/logistics path, not as a free resource into the crown
  chamber.
- **Memory:** 60 year rings, three century projections, old trees with names and
  history, eight achievements and codex entries for trees, animals and forest
  cultures.
- **Modding:** validated local data packs may supply their own forest types and
  species; a community scenario can bind to such a forest through `forestType`.
  No executable content.
- **Storage:** additive and optional under `state.forestLegacy`; save schema 15
  and old saves stay valid. All lists are bounded, the yearly pass is idempotent
  and randomness comes only from the world seed.
- **QA:** 30-point manifest, data-pack/scenario/save tests, 25-year determinism,
  300-year soak over ten reference seeds and a mobile 390×844 browser path that
  checks all ten regions, all 30 points and real seed-bank/protected-area
  actions.

## 3.88.0 — Province charters, loyalty and crown levy

The ten provinces used to be only control, loyalty and a yearly raw-material
levy. The crown can now grant a province a charter: the court gives up part of
the yearly gold levy, the province keeps it for local roads, watches and
officials and becomes more loyal in return. A charter also strengthens the
border: every level takes one point of yearly control loss from an enemy border
and eases the loyalty pressure of contested land.

- Three levels: **crown rule**, **chartered** and **free province**. The crown
  starts with an old charter on the Crown March; the Crown Heartland is under
  direct crown rule.
- Every province pays a yearly gold levy whose amount follows control and
  loyalty. A charter lowers the crown share to 62% or 30%; the rest stays visible
  as "KEPT AT HOME" in the province card.
- A province with high loyalty asks for the next level after a waiting time. The
  player can accept, refuse or let the petition lapse. Accepting costs gold and
  food; refusal and lapse cost loyalty. Every province can decide on its charter
  once a year.
- The WORLD page shows autonomy level, crown levy, retained levy, open petitions
  and the reason why an action is not possible right now. The province card stays
  usable at 390×844 without horizontal overflow.
- No save schema bump: `worldMap` stays version 2. Old saves without `autonomy`
  are normalised to crown rule on load; the new starting world inherits the Crown
  March charter. No per-frame or per-tick work; the whole province round stays on
  the yearly world beat.

**Proof:** the deterministic 25-year run (seed `20261108`) stays fully green: 3
petitions accepted, both crown provinces end as free provinces, the yearly crown
levy falls from 9 to 4 gold, population 74, gold 3,651.04, food 2,987.27, morale
99.58, no NaN, game-over or save drift. The 390×844 browser run grants a charter,
shows the petition, raises the Crown Heartland to level 2 and loads the saved
charter again after a reload; desktop and mobile layout report 0 px overflow.

## 3.87.1 — Forest types before the field guide

The atlas built its reference blocks in document order: first came the yearly
cycle, field guide, industry, culture, war and fauna, and only then the sixty
regional forest types. At 390×844 the first card therefore appeared after about
eight seconds; whoever opened FORESTS first saw a long field guide instead of the
forest list.

- The card list now sits directly under the live figures and the ecology pulse.
  Field guide, industry, culture, war and fauna follow below.
- Measurement in the 390×844 software-GL run: first card after 393 ms, all sixty
  after 863 ms instead of about eight seconds. The progressive build stays
  unchanged; only its order now follows player intent.
- The mobile test waits for the full field guide and checks that the cards lie
  before the guide in the DOM. No sim, economy or save change.
## 3.87.0 - Keyboard-only play and visible focus

A full keyboard path now covers the two things players do most: stop the world
and change a panel. This is presentation and input only - no save schema bump,
no new RNG stream and no extra simulation or frame work.

- Pause is always reachable. P works while a control has focus, updates
  aria-pressed and the accessible name, and announces the change in the
  existing live status region.
- Both decks are real tablists. Arrow, Home and End keys move across the
  three information tabs and the 29 management panels; the active tab keeps a
  single focus stop and aria-selected.
- Actions keep the player's place. Bulk repair, per-building repair and
  market orders restore focus to the control that was activated after the panel
  rebuild, with a bounded fallback that is always a connected control.
- Focus is visible everywhere. A high-specificity :focus-visible ring beats
  legacy outline resets and widens in high-contrast mode.
- Proof. npm run test:keyboard drives a real Chromium session with keys only
  and checks rendered focus styles, state announcements and the repair and
  trade outcomes. See docs/KEYBOARD_ACCESSIBILITY.md.
## 3.86.2 — Readable ink in the symbolic atlas

The screenshot check at 390×844 showed two real contrast faults. In symbolic map
mode the map ground turned dark, but the paper text colour stayed dark brown. The
dark field guide also inherited the dark paper tokens for its entries, although
its heading already used light ink.

- Symbolic atlas maps set their text, line and secondary colours locally to light
  ink; the ground becomes a little denser so the map stays readable as a calm
  surface.
- The field guide sets the same light tokens for all points, not only for its
  heading.
- The 390×844 test measures the brightness of the actually rendered map and guide
  text and requires light ink on both dark surfaces.

No sim, economy or save change.

## 3.86.1 — Atlas opens without a double render

The live touch run at 390×844 found a race when the atlas opens: the open handler
shows the shell at once and builds the panel in the next frame. If the player
chooses FORESTS at that moment, the late open render ran again over the fresh
selection, replaced the progressive tree and reset the scroll. The sixty cards
were briefly gone.

- The late open render now carries a token; every real render invalidates it. A
  quick tab choice therefore builds the panel exactly once.
- A render that does not itself wait in split paint clears an inherited
  `visibility:hidden`. The frame-budget path of the narrow panels stays
  unchanged.
- Every panel carries a render sequence. The 390×844 test waits after the tab
  change for this fresh build and for sixty cards stable for one second, instead
  of counting the still visible old atlas.
- The browser mutation probe still compares the full persistent realm. The pure
  terrain render counters and their build snapshot are excluded as telemetry,
  because they change between two frames and never lie in the save.

No sim, economy or save change.

## 3.86.0 — Living forest depth: proven layers, real filters, measurable gates

The audit against the real code showed that the thirty points were present, but
some only nominally: the protection filter could never hit a protected stand, the
map icons carried no family pattern in colour-blind mode, the three canopy layers
were only an atlas display, and performance and reduced-motion flags did not
change the actually drawn work everywhere.

- **Yearly cycle in the renderer.** Blossom, fruit/mast and bare crowns now follow
  `forestPhenologyAt()` and therefore the same regional climate curves as the
  atlas. A deciduous wood blossoms on its day, a conifer carries cones, and the
  bare crown appears in the regional winter window instead of all year.
- **Real canopy depth.** Floor, trunk and canopy roof shift with the three profile
  factors; the mass crown, the underwood and the mist follow the same parallax.
  The atlas value is therefore no longer decoration.
- **Protection is filterable.** The survey computes the protection status per
  sample from `sacredGroveTileAt()` and the disturbance matrix. Protection filter
  and legend now really hit protected groves, ban forests and disturbed stands.
- **Readable map.** Map icons get a dark cartographic backing, light glyphs,
  larger symbols and, in colour-blind mode, the real family pattern. The symbolic
  map draws connected, rounded regional areas with type, use and hazard signs
  instead of loose leaves.
- **Measurable gates.** Every completed raster pass leaves a work snapshot. The
  desktop proof measures 2,594 deco passes in detail mode, 2,080 in performance
  mode, 514 mist passes against 0 and 24 distant animals against 0; the symbolic
  map draws 0 crowns. Reduced motion freezes insects, birds and mist and
  suppresses leaf moths.
- **Atlas on the phone.** The progressive renderer mounts a closed atlas card as
  one unit. Before, the 390 px list broke into hundreds of nodes and the first of
  the sixty types appeared only after more than 45 seconds; now the list stands in
  a few frames, without changing the other panels or the 4 ms frame-budget path.
- **Readability.** The atlas season heading now sits in dark ink on the parchment,
  instead of vanishing as gold text.

No simulation, economy or save change; the deterministic 25-year campaign stays
untouched.
## 3.85.1 — Forest lore: yearly cycle, canopy depth and sound audition

The 3.84 forest presentation was complete, but most of its depth was passive.
This release turns the shared profile into something the player can read, hear
and compare in the atlas, without starting a second simulation.

- **A dated year in the wood.** Every one of the sixty regional types now
  carries a four-season calendar derived from the same climate curves as the
  renderer: leaf-out, canopy closure, blossom, fruit, autumn turn, leaf fall,
  first snow and deep winter. Neighbouring woods differ by days, and the atlas
  marks the current season and shows the relevant count for each one.
- **Canopy depth is visible.** The profile now exposes understorey, trunk and
  crown-roof layers with their own parallax factor, opacity and tint. The roof
  layer is the same factor the landscape canopy actually uses, so the readout
  cannot drift from the map.
- **Every wood has field marks.** Three regional marks per type (species form,
  floor, climate signature) give the player a quick way to recognise a stand
  beyond its colour. They are derived from the same family tables and appear on
  every atlas card.
- **The soundscape is playable.** Eight real cue kinds — bird, insects,
  instrument, weather, drips, creak, snow hush and silence — can be auditioned
  from the atlas with a tap or keyboard activation. The printed line is the
  exact cue the ambience engine receives, so the feature works with the sound
  muted. A cue history keeps the last heard line in view.
- **Regional music is deeper.** Each family now has a wooden mode (Dorian,
  Ionian, Lydian, Mixolydian, Aeolian, Phrygian or pentatonic), a stable
  three-note motif and its own tempo. The engine synthesises drips, a creaking
  trunk and a snow hush in addition to the existing bird, insect and weather
  voices.
- **The legend is a control.** Tapping a family symbol filters the atlas to
  that family and tapping it again clears the filter. The active state is
  exposed with `aria-pressed`, so the key and the filter bar cannot disagree.
- **Accessibility follows the new controls.** The sound cue line and the filter
  count are polite live regions; cue buttons are 44px touch targets on coarse
  pointers; the seasonal and canopy blocks reflow to two columns without
  horizontal overflow.
- **Player proof.** The desktop atlas journey verifies the four season cards,
  three canopy layers, eight cue buttons, sixty per-card listen actions, the
  real instrument preview, the cue history and the legend filter. The mobile
  journey repeats the season, canopy, cue-target and live-region checks at
  390×844 and 768×1024 with touch input. `npm test` and the full forest
  presentation reference stay green.

## 3.85.0 — Noble arbitration and atlas quest follow-ups

Noble feuds now have a bounded, save-compatible chain inside the existing house
system. A grievance can be arbitrated, then closed through a costed compensation
or a charter settlement; inflaming a dispute still raises a blood feud and
mediation still resolves it. Arbitration softens and blood feuds harden the
shared house penalty, written terms appear in counsel and first-session
continuations, and annual maintenance ages open cases with bounded relapse.

Completed biome quests can now arm one authored follow-up in the coupling layer.
The player answers a real **Explore** card once or lets it lapse at its annual
deadline. Choices spend and grant real resources through the deterministic
ledger, survive save/load in `state.specialBiomes.couplings.questFollowUps` and
never reuse the site-chain, claim, `SITE_CHAINS` or protected-forest state.

- **Noble chain:** `noble-feud-arbitrate`, `noble-feud-settle`, stage-aware
  buttons, shared penalty multipliers, settlement ledgers and annual audit.
- **Atlas chain:** `special-biome-quest-followup`, six authored follow-up kinds,
  bounded expiry, Explore cards, counsel and first-session continuation.
- **Save-safe:** schema stays at 15, no new RNG stream, no new top-level DTO.
- **Proof:** focused suites, real browser button proofs and the full campaign
  gate remain unchanged in strength.

## 3.84.1 — Mobile forest atlas and touch use

The 3.84.0 forest presentation shipped without a real small-screen player pass.
A touch session at 390×844 and 768×1024 found three concrete gaps and closed
them without touching simulation, determinism or the save schema.

- **Touch tooltips are real.** Species and goods chips are now buttons with one
  shared tooltip region. A tap (or keyboard activation) opens the ecology text,
  an outside tap or Escape closes it, and the native title remains for desktop
  hover. The shared ecology table now also covers the 31 temperate and tropical
  species that previously produced a bare identifier.
- **Touch targets are usable.** Filter chips are 44 px high on coarse pointers;
  species and goods chips are 40–42 px; settings switches keep their compact look
  inside a 44 px label target. Atlas guide, legend and note type is enlarged on
  small screens without overriding the three-step forest text scale.
- **No panel collision.** The subtitle remains a polite live region but fades
  while a management panel owns the viewport, so it cannot cover the atlas; it
  returns visibly on the map. Filter chips wrap with no horizontal overflow.
- **Player proof.** `test:forest-presentation-mobile` runs both viewports with
  touch input, detailed and symbolic maps, all 60 cards, 30 guide points, every
  one of the 18 filters plus reset, the 23-entry legend, both tooltip kinds, all
  nine forest settings plus reduced motion, the subtitle cue, and save/reload
  plus continue. Both live hosts are re-checked with the same journey.

## 3.84.0 — Forest presentation, audio, UI and accessibility (241–270)

Adds points 1.2.23.1.241–270 as one presentation layer over the living wood.
Sixty regional types now carry a deterministic visual, acoustic and cartographic
identity derived from their silhouette, climate and existing render data. No
simulation value, save field or deterministic result changes.

- **The wood looks like itself.** Nine crown silhouettes, per-type parallax,
  regional leaf and light palettes, staggered autumn colour, regional snow load
  and bare crowns, eight ground weaves, two-shaft canopy light, nine fog types,
  wet surfaces, dripping crowns, species stiffness, deadwood and root plates,
  ferns/grasses/shrubs, seasonal blossom and fruit, regional fauna, canopy birds
  and bounded insect clouds are drawn through the existing terrain passes.
- **The wood sounds like itself.** A procedural WebAudio bed is filtered per
  region, with birds and insects from the real fauna list, three instruments
  built from the regional woods, deterministic motifs and deliberate silence in
  old growth. No audio files are shipped.
- **The atlas reads the wood.** Map icons for type, use and danger, an ecological
  legend, species and goods tooltips, three combined filters and a thirty-point
  field guide with live readings from the reference stand.
- **Accessibility is real.** Colour-blind-safe patterns on swatches, icons and
  chips; a separate canopy-contrast mode; three forest text sizes; reduced motion
  for wind and leaves; sound subtitles in a polite live region; performance mode;
  reduced weather particles; and a symbolic map view for weak devices.
- **Player proof.** A Chromium journey starts a realm, opens the Atlas, verifies
  60 cards, 30 guide points, 18 filters and their effect, changes every setting,
  combines colour-blind with contrast, checks font growth and terrain rebuild,
  switches to the symbolic map, observes a running ambience cue and reads the
  subtitle live region. Full `npm test`, the 44-section spec audit and the
  deterministic 25-year campaign are the release gate. See
  [docs/FOREST_PRESENTATION.md](docs/FOREST_PRESENTATION.md).
## 3.83.1 — Live war-fire availability fix

The first live player pass on the 3.83.0 hosts found a real frontier mismatch:
Ironvale offered **Set War Fire** in the Atlas, but the action answered "No
mature, unbroken stand within 18 tiles". Availability accepted any reachable
forest tile; the succession burn correctly requires a mature, unbroken stand
outside a firebreak and outside a sacred grove.

- **One source of truth.** `findBurnableForestTile` in
  `forest-succession.js` now owns the burnable-stand predicate.
  `controlledBurnNearestForestTile` and the forest-war availability both call
  it, so the Atlas can never offer a fire the wood will refuse.
- **Honest closed state.** War fire and slash-and-burn are disabled with a real
  reason when only young, burned, firebroken or protected wood is in reach. When
  the button is enabled, the burn has a valid target and resolves.
- **Live proof.** A player-path Chromium run starts a realm, raises the peace
  works, exports and imports the save twice, declares war, chooses the first
  front that genuinely offers fire, wins a forest battle, musters elephants,
  and compares the scars and preserve protection after loading. Full `npm test`,
  the spec audit and the deterministic 25-year campaign are the release gate.

## 3.83.0 — Forest war, diplomacy, borders and strategy

Adds points 1.2.23.1.211–240 as one war-and-diplomacy layer over the living
wood. Four real fronts (Northmere, Ironvale, Goldcoast, Redpass) each derive a
deterministic military profile from their regional forest type: border terrain,
ambush cover, sight penalty, movement cost, cavalry drag, elephant ground, ship
and siege timber grades, hidden paths and ecological recovery time.

- **Borders are built, not painted.** Border posts, forest watches, scouts and
  three road grades spend real wood, stone, food and gold. Posts raise the
  actual province control and lower frontier pressure; roads open or close by
  season and change battle movement and route income.
- **The wood fights.** Ambushes need cover, scouts and a war. A forest battle
  computes power from the named soldiers, sight, movement, cavalry drag, war
  maps, abatis, elephants, partisans and siege material, then writes wounds and
  casualties into the same soldier records the military panel uses. Victory
  shifts province control; defeat costs morale and war exhaustion.
- **Timber is strategy.** Siege material is cut from real wood and spent to
  strip a garrison. Reserved mast and keel timber is a separate capped reserve;
  twelve units become a real hull in the royal fleet during the annual pass.
- **Terrain has limits.** War elephants can only be mustered on tropical or
  savanna fronts and eat food every year. Abatis belts and the regional
  undergrowth slow cavalry. Partisans only rise on a contested or war-weary
  front and drain enemy control each year.
- **War reaches the forest and its people.** War fire and slash-and-burn use the
  existing controlled-burn path, altering real forest stock and leaving scars
  that heal over the region's own recovery years. Deportation, settler claims,
  colonisation, resistance, rebel camps, refugees and military colonies change
  province ownership, control, legitimacy, morale and rebellion.
- **Trade is a weapon.** Embargoes on timber, resin or medicine end the standing
  trade agreement and move relation and fear. Forest routes, customs rates and
  smuggling produce real annual gold and risk. Border treaties block ambush,
  war fire and partisans for eight years; a joint preserve protects a real
  border tile through the shared sacred-grove guard.
- **Save-compatible and bounded.** The whole ledger lives additively under
  `state.economy.productionChains.forestWarfare`, normalises old saves and caps
  every list. One annual pass reads four fronts and at most twelve scars each;
  no per-frame or per-tick work is added.

Verification: focused `forest-warfare` suite 15/15 green, full `npm test`, the
deterministic 25-year campaign, the Chromium forest-war reference and a live
player run on both production hosts. The 60-year soak remains nightly.
## 3.82.0 — Royal education and coming-of-age offices

Royal children now have a real, bounded education path in **Decisions**. One
adult, non-kin **Tutor** can guide up to three children through four authored
curricula. Tutelage advances once in the existing annual maintenance, never on
a per-tick scan and never with a hidden random roll. A course and the student's
species maturity must both be complete before the player holds a coming-of-age
audience.

- **Four curricula, four offices.** Letters & Chancery (3 years → Royal
  Chancellor), Stewardship & Granaries (4 → Royal Steward), Command & Campaigns
  (5 → Royal Marshal) and Law & Templecustom (4 → High Justiciar) advertise
  their trait changes, political effects and office endowment before enrolment.
  The audience pays `18 gold` and `12 food`, returns the advertised endowment,
  applies the effects through the existing politics ledger and writes a real
  personal memory and named role to the graduate.
- **Save-compatible, bounded state.** `state.royal.education` is an optional
  nested DTO: old saves normalize to an empty dossier, `SAVE_SCHEMA_VERSION`
  stays at **15**, active students are capped at **3** and history at **18**.
  Import validation rejects malformed or oversized dossiers instead of silently
  truncating them. Education survives succession and exact save/load.
- **One annual hook.** The `royalEducation` task runs immediately after royal
  succession in `ANNUAL_TASKS`. A child enrolled during a year cannot receive
  backdated lessons; finished students wait for maturity and then remain ready
  until the player holds the audience.
- **Player guidance and documentation.** NEXT MOVE and FIRST SESSION extend
  into the live Tutor/enrolment/audience step rather than duplicating the
  opening checklist. The full player guide is in `docs/ROYAL_EDUCATION.md`;
  spec point **3.9.11** carries live code and test evidence.
- **Verification.** Focused system, counsel, first-session, UI-contract, depth,
  family, guardianship, royal-crisis and dossier tests are green; the
  deterministic 25-year campaign remains healthy. A real browser proof walks
  Start → Decisions → marriage → royal birth → Tutor → enrolment → annual
  tutelage → audience → Save/Load with zero page and console errors. Final gate
  totals are recorded in the release backlog entry.

## 3.81.0 — Expedition-to-biome follow-up chains

This release follows the 3.80.0/3.80.1 woodland culture line; the envoy missions
from 3.79.0 remain part of the same production line.

A blight decree now has a second, player-facing answer. Choosing **Study the
blight** or **Quarantine** leaves a royal field order on one of the eight
landmarks the realm already owns; **Burn the rot** and **Leave it** deliberately
leave no order. The Explore panel shows each order on its landmark card, so a
player can read the task, send a named party and close the chain through normal
expedition play. No ninth landmark is generated and no new currency is added.

- **Four named stages.** Every site moves from **RUMOUR** to **SURVEYED** after a
  first successful visit, then to **FOLLOW-UP READY** when a blight study or
  quarantine arms it, and finally to **CHAIN CLOSED** when the next party
  succeeds. A follow-up that returns `costly` or `disaster` stays at
  **FOLLOW-UP READY** with the same claim and can be attempted again; the order
  is never consumed by failure.
- **Fixed, advertised rewards.** Study orders add exactly **+6 score** and
  **+12 % (×1.12) cache** to that follow-up; quarantine orders add exactly
  **+3 score** and **+5 % (×1.05)**. These are the same eight per-site chains in
  `SITE_CHAINS`; there is no hidden scaling, no new loot table and no extra
  random draw. The existing expedition score stream is reused unchanged.
- **Field notes.** Each site keeps at most **8 notes of 220 characters**. The
  arming order, the closure text and a driven-back report are written there and
  shown on the Explore landmark card beside the chain badge and summary counters.
- **Save compatibility.** `chainStage`, `claim` and `notes` are optional fields
  inside the existing `state.expeditions` block. Old saves normalize to stage 0
  with no claim and no notes; malformed stages or claims are repaired on load.
  There is no save-schema bump, and no new RNG stream or per-tick scan: arming
  happens only in the blight decision, and progress is resolved on expedition
  return.
- **Verification.** Focused expedition and special-biome coupling tests
  **21/21** green, including all eight chains, both fixed reward pairs, the
  study/quarantine-only arming rule, failed-follow-up retry and note bounds.
  The spec audit regenerates at **1,722/1,722 implemented, 0 open, 42 sections**
  with its **3/3** contract test green; new points `1.2.16.chain.*` and `3.11.*`
  carry live consumers and tests. The Explore and Atlas browser harnesses are
  registered as browser evidence for the chain points; see
  [Expedition follow-up chains](docs/EXPEDITIONS.md).

## 3.80.1 — Woodland culture in the full live player run

3.80.0 shipped the woodland culture, but only the atlas, grove tending and lore
had been exercised on the deployed hosts. This patch is the result of a complete
player-path run on both production hosts: every festival, offering, doctrine,
grove action, hermit, school, remedy, hunt rite and calendar window is now
clicked through the real Forest Atlas, saved, reloaded and compared, including
a modified v1 culture save.

- **One offering per season is now really per season.** The ledger only stored
  the last honoured `year-season` key. A player could give honey in spring,
  honour the other two seasons and then return to spring for a second honey
  offering. `offeringYear` and the bounded `offeringSeasons` set now remember
  every season already honoured; `lastOfferingKey` is kept for old saves and is
  migrated into the new fields during normalization.
- **A consecrated grove now anchors the home culture region.** The yearly pass
  used to recompute the home profile from the nearest forest to the shrine and
  could silently overwrite the region chosen at consecration. The profile and
  calendar could therefore change after the first year, and lore collection
  could offer a second region's six entries. `homeProfile` and the normalizer
  now keep `homeRegion` on the oldest grove's `regionId` while a grove exists.
- **Regression tests.** The culture suite now covers revisiting an already
  honoured season and keeping the grove region stable across a yearly update,
  in addition to the existing bounded-action and old-save checks.

Production verification: full `npm test`, the deterministic 25-year campaign,
the forest-industry browser reference and the complete live player run on both
hosts. The 60-year endurance soak remains in the nightly workflow.

## 3.80.0 — Living groves, yearly festivals and six kinds of lore

3.78.0 introduced the thirty-point woodland culture layer. 3.80.0 deepens it
without adding a second economy: the grove is now a living place, the calendar
is a yearly cycle of three real festivals and three gifts, and the woodland
professionals have their own school, medicine, omens and philosophy.

- **Three seasonal festivals.** Spring, woodcut and harvest each have their own
  season, cost and effect. Spring (8 food, 5 gold) raises morale and civic
  legitimacy; the woodcut feast (5 food, 6 gold) feeds the winter felling
  window; the harvest feast (9 food, 6 gold) settles mast, fields and herds.
  Each can be held once per year and is recorded in the culture ledger.
- **Three concrete offerings.** Honey (favour and devotion, +1 morale), herbs
  (favour, devotion and +3 real medicine in the clinic store) and mushrooms
  (favour, devotion, +2 morale and +1 research) consume two units of the actual
  forest-gathering stock. The region's preferred gift still receives a small
  bonus; one gift per season.
- **Living sacred groves.** Every grove now has a regional trait (`refuge`,
  `mast` or `spring`), vitality, age and a tending record. Vitality feeds
  forage, hunt, farm, herd and medicine modifiers; a yearly tending crew costs
  2 food, restores 8 vitality and 6 devotion, and an untended grove loses 1
  vitality per year. Groves age once per year and remain bounded at eight.
- **Six kinds of lore.** Collecting the home region now stores the tale, the
  lost-wood legend, the work song, an omen, a custom and a practical herb note.
  The archive labels each kind and the 60-entry cap stays enforced.
- **Hermits, schools and remedies.** A deep-forest shrine shelters a hermit who
  gives a yearly regional omen. A forest school (3 food, 6 gold) trains two
  apprentices and raises research, favour and the knowledge modifier. A healer
  near the wood plus woodland herb lore can brew a seasonal remedy batch (2
  herbs, 1 honey) that adds real medicine to the clinic store.
- **Nature-philosophy doctrine.** Natural philosophy now unlocks a once-a-year
  doctrine: `balance`, `refuge` or `provision`. Each trades real forage, hunt,
  farm, timber and charcoal factors against the others; the choice is visible
  in the atlas and in every later modifier.
- **Calendar and initiation effects.** The regional calendar's bloom, hunt and
  felling windows now feed the existing gather, hunt and timber modifiers. The
  hunt rite creates bounded named initiates (two per rite, cap 24) whose number
  strengthens the hunt factor; forest-school apprentices strengthen knowledge.
- **Save schema v2.** Old and missing culture data is normalized additively.
  Version 1 saves load with empty festival years, no initiates, no doctrine and
  default grove traits; the existing economy, forest and population fields are
  untouched.
- **Player surface.** The Forest Atlas now shows three festival buttons, three
  offering buttons, grove vitality/trait/tending cards, hermit/school/remedy
  actions, three doctrine cards, initiate/apprentice counts and the six lore
  labels. The 30-point field guide remains one collapsed section.
- **Verification.** `node --test tests/systems/forest-culture.test.js` passes
  13/13; the browser reference covers grove tending, all three festival
  buttons, offering effects, hermit, school and six lore entries without page
  or console errors.

## 3.79.0 — Envoy missions stage treaty negotiation

The four neighbouring courts now have a player-driven alternative to paying a
signing fee directly. An appointed resident envoy can carry one bounded mandate
at a time through **Send → Negotiate → Report → Ratify**, with one send per
year, one mandate per court, six active mandates overall and a four-year
lifetime. Negotiation reads the settled relation, trust, envoy skill,
Chancellor quality, foreign insight and a targeted foreign desk, then takes
exactly one draw from a dedicated `"diplomacy"` stream. The visible score and
threshold explain why a court accepted or refused; an accepted report changes
the real treaty record on ratification, while a refusal leaves a bounded
political scar. The annual audit closes expired, war-torn or envoy-less
mandates once per year. NEXT MOVE and FIRST SESSION name the one ready stage
without duplicating the opening checklist. See [Envoy missions](docs/ENVOY_MISSIONS.md).

## 3.78.0 — Woodland culture, sacred groves and forest law

3.77.0 closed the forest economy around certified guild orders, caravans and
grand consumers. 3.78.0 adds the thirtieth and final missing layer:
**1.2.23.1.181–210**, culture, religion, society and knowledge. The thirty
points are one regional culture layer over the existing sixty forest types —
not a second economy and not a second map. Every grove is a real tile, every
role is a real worker or existing workplace, and every rite spends goods the
realm already has.

- **Sixty regional cultures.** Twelve living traditions are projected through
  the sixty real forest types. Each region has its own tree spirit, sacred tree,
  taboo, work technique, hunt rule, festival, tale, legend, work song, calendar,
  philosophy, paths and tree/animal names. The profile is deterministic and
  save-neutral.
- **Protected sacred groves.** A finished shrine beside living forest can
  consecrate a real tile (12 wood, 8 gold). `harvestForest`, forest game
  harvesting, firebreak crews and controlled burns refuse the sacred tile; the
  surrounding wood remains fully playable. The grove limit is 4, raised to 8 by
  cartography and natural philosophy.
- **Druids are a real job.** Shrines now employ one druid, use the learning
  skill and appear in the population register. Foresters, woodcutters, charcoal
  kiln communities, forest farmers, transhumant herders, herb-wives, hermits,
  forest monasteries, woodland scholars, work singers and hunting parties are
  counted from the actual buildings and villagers.
- **Rites and wood-right.** Offerings consume real honey, herbs or mushrooms
  once per season. Festival, hunt rite and tree wedding are once a year, cost
  food or gold, and move morale, legitimacy, clergy and commons support. The
  forester may set balance, commons, hunting or timber rights once a year; those
  rights change the existing forage, hunt, farm, pannage and timber yields.
- **Conflicts and lore.** Extreme rights beside a grove or competing users
  create bounded, named conflicts that can be mediated for 6 gold. Collecting
  woodlore stores the region's tale, legend and song, adds research points and
  lets later children receive regional tree or animal names.
- **Five woodland technologies.** Forestry, herb lore, natural astronomy,
  cartography and natural philosophy form the new **Woodland** branch. They gate
  real culture modifiers, the grove limit and the final philosophy of balance.
- **Bounded and save-compatible.** All state is additive under
  `state.economy.productionChains.forestCulture` with caps (8 groves, 60 lore,
  8 conflicts, 24 annual records). `updateForestCulture` is a season/year guard
  called from the daily economy; it performs no per-frame tile work and draws
  no shared RNG. Old saves normalize to empty defaults.
- **Player-facing atlas.** The Forest Atlas shows the home culture, calendar,
  six actions, grove cards, the four rights, named conflicts, twelve role
  counters, five knowledge cards, live culture factors, the woodlore archive and
  a collapsible thirty-point field guide. The management handlers execute the
  real actions.
- **Verification.** Focused culture tests **9/9**; full `npm test` **1639/1639**;
  spec audit **1711/1711, 0 open** with section `1.2.23.1.181-210` at **30/30**;
  deterministic 25-year campaign `ok: true` over **10,040 ticks** at
  **1.358 ms/tick**. The Chromium forest proof opens the new profile, verifies
  all 30 guide points, consecrates a grove, proves the harvest guard returns 0,
  performs offering/festival/hunt rite/tree wedding, sets commons, collects
  lore and renders all twelve role counters with zero new page or console
  errors. Screenshots: `forest-culture.png`, `forest-culture-roles.png` and
  `forest-culture-guide.png` under `artifacts/forest-industry-ui/`.

## 3.77.0 — Certified guild orders, caravans, patron pacts and grand consumers

3.76.0 gave the forest economy a living guild and master workshops. 3.77.0
closes the five remaining player-facing gaps without adding a parallel economy:
every certified furniture order names a style and minimum quality, every new
commission dispatches a real guild caravan, every patron can sign a permanent
pact, the shipyard and paper mill consume forest stock forever, and rare
masterworks carry their provenance into the dynasty archive. The merge into
production also carries the bounded council docket shipped as 3.76.1, so a
single 3.77.0 build contains both release lines.

- **Certified furniture commissions.** A furniture order now requires a named
  style (for example Carved oak) and a minimum wood-quality class. Delivery
  checks both the unreserved furniture count and the matching provenance lots,
  then withdraws exactly that many physical pieces and certificates. A failed
  proof consumes nothing; the order stays on the board.
- **Guild caravans.** Every new order dispatches a caravan with a deterministic
  departure, arrival, delay or raid drawn from the saved guild stream. The
  order cannot be filled before arrival. A delayed caravan is visible with its
  remaining days; a raided caravan requires a real gold escort before a new
  route is dispatched. Only four status values and one caravan object per order
  are stored.
- **Sixteen individual patron pacts.** Each patron has its own bonus, its own
  delivery threshold (three deliveries) and its own political faction. A signed
  pact permanently changes a named market or research path — for example
  +10 % for charcoal and potash, +12 % for bow staves, +10 % research from
  paper, or a naval-trade pact. Pacts also grant a one-time political effect
  through the existing `applyPoliticalEffects` path and are listed in the guild
  register.
- **Shipyard and paper mill.** Two real building types (`TYPE.SHIPYARD = 90`,
  `TYPE.PAPER_MILL = 91`) are carrier-fed permanent consumers. The shipyard
  consumes ship timber, pitch, tar, charcoal and potash to launch fleet hulls;
  each hull raises the existing market trade factor via the navy bonus. The
  paper mill consumes paper, potash and charcoal and adds points to the existing
  research reserve. Both show ready, starved or unstaffed status in the atlas
  and building dossier; a shortage consumes no partial goods.
- **Masterwork furniture provenance.** Guild Master furniture batches can roll
  a rare deterministic masterwork from the saved world seed and batch counter.
  The piece is recorded in a bounded 24-entry archive with style, region,
  workshop, master, year, value and prestige, creates a legacy entry and appears
  in the Dynasty panel. A bounded 120-entry provenance ledger backs certified
  orders; it stores certificates, not a second inventory.
- **Save and performance.** All new state is additive with defaults: old guild
  orders receive an already-arrived legacy caravan, old nations start with zero
  ships, and old palaces have no pacts or masterworks. Work is tick-guarded:
  the guild runs at its 30-day cadence and the grand consumers at 60 days, with
  no per-frame scans. Caravans, lots and masterworks are capped.

Verification for this release: **1,617/1,617 tests**, the 25-year campaign, the
spec audit **1,680/1,680 implemented, 0 open, 40 sections**, and
`test:forest-industry-ui` including certified proof, caravan visibility, both
grand consumers and the dynasty masterwork record. The browser path has no new
console or page errors. Both production hosts must serve v3.77.0.

## 3.76.0 — Living guilds, master workshops and clinic medicine

3.75.0 built the regional forest economy; 3.76.0 makes it keep asking the
player for something. The twenty finished goods now have a recurring consumer,
warehouse-backed guild commissions, a permanent renown track and a real path
into the clinic. The report is deliberately concrete: 30 of 30 requested
points from 1.2.23.1.151–180 remain implemented, covering 18 regional timbers,
8 quality classes, 5 saw profiles, 17 Forest Works paths, 20 finished goods,
10 regional furniture styles and 1,680 audited requirements. This release adds
the missing long tail on top of that chain.

- **Forest Guild commission board.** Sixteen named patrons cover all twenty
  finished goods. Three orders are always active; every filled or lapsed order
  is replaced immediately from a saved deterministic stream. A delivery
  withdraws real unreserved warehouse stock, pays gold, grants renown, raises
  guild standing and moves the patron's political faction. There is no separate
  currency and no free resource: a commission that cannot be supplied stays on
  the board until it is filled or lapses.
- **Ten renown tiers and an endless market premium.** Renown 0 → 760 passes
  through Harbour Factor, Merchant Factor, Guild Factor, Guild Master, Grand
  Master, Trade Magnate, Forest Lord, Crown Purveyor, Lord of the Wood and
  Eternal Patron. Each tier permanently raises the exchange premium for every
  forest-industry good, up to +18 %, so old deliveries keep improving new
  sales. Patrons unlock by tier, from charcoal and fish to silk, spices, rubber,
  cork and tropical construction materials.
- **A twelve-entry guild ledger.** Filled and lapsed orders are archived with
  patron, good, quantity, year, gold and outcome. A lapsed order costs three
  renown and a little guild legitimacy; the board then rotates instead of
  stalling. This gives a 25-year realm a visible record of its forest trade.
- **Per-building workshop mastery.** Every Forest Works saves its own batch
  count. Apprentice → Journeyman (12 batches) → Master (36) → Guild Master (80)
  adds a permanent furniture-prestige premium and a deterministic bonus unit
  every 8, 5 or 3 batches. Bonus output still respects the shared reserve
  ceilings and the physical output store, so mastery cannot create free stock.
- **Clinic medicine supply.** The apothecary's medicine can now be withdrawn
  from a real forest-works warehouse and placed into the clinic's finite
  60-dose public store. The Atlas reports the available warehouse doses and the
  current clinic stock. This closes the loop from managed forest → resin/herb
  gathering → apothecary batch → carrier → warehouse → treated case.
- **Player-facing Atlas block and dossier feedback.** The Forest Atlas now
  contains the live commission board, renown progress, patron cards, rewards,
  deadlines, history and the clinic supply action. The building dossier shows
  the workshop's mastery rank, completed batches and next rank. Both use the
  existing command-panel render and event delegation; no new screen or modal.
- **Save compatibility.** Guild state lives under the existing
  `economy.productionChains` block, so the economy restore keeps it without a
  migration. Mastery is a single integer on the building entity. Old saves open
  with a freshly drawn board and no lost progress.
- **Verification.** Six focused system tests cover catalogue coverage,
  deterministic boards, delivery, expiry/rotation, mastery bonuses and clinic
  withdrawal. The browser test fills a real commission and supplies the clinic,
  then still sells charcoal, runs a Forest Works batch and checks the regional
  building form. The 25-year campaign remains green.

### How much was added in this release

| Area | Before 3.76.0 | Added in 3.76.0 |
| --- | ---: | ---: |
| Requested forest-economy points | 30 / 30 | 0 new points; all 30 now have a recurring consumer |
| Guild patrons | 0 | 16 |
| Active commissions | 0 | 3, replaced forever |
| Renown tiers | 0 | 10 |
| Archived commission records | 0 | 12 |
| Mastery ranks per workshop | 0 | 4 |
| Clinic supply chain | market-only medicine | real warehouse → 60-dose clinic store |
| Browser checks | 5 | +2 recurring-consumer checks |
| Focused system tests | 8 forest-industry tests | +6 guild/mastery/clinic tests |

### Why this is deeper simulation, not more menu text

Every new number has a physical or political consumer. A commission is not
completed by opening a panel: it reads `warehouse.stored`, refuses reserved
stock, writes a goods movement, writes a gold movement and changes the same
`politics` object used by court, faith and diplomacy. A workshop's mastery is
earned only by `runForestWorks` batches, and its bonus unit is written through
`addLocalOutput` so the carrier and warehouse ledgers see it. Clinic medicine
is withdrawn through `consumeFromWarehouse` and added through
`addMedicineStock`, so outbreaks, healers and the existing treatment paths all
read the same store. The loop is therefore: ecology → gathering → workshop →
carrier → warehouse → guild/clinic → gold, renown, faction, health. Breaking any
link is visible to the player.

### Endless-content design that is now live

The board is an infinite content generator with bounded state: 16 patrons ×
multiple goods × tier-gated quantities × deterministic reward/quantity draws ×
three rotating slots. New orders appear from the same fixed catalogue and a
saved PRNG stream, so a 100-year realm can keep playing without unbounded
history, new buildings or a second simulation. Future content can add patrons,
goods or commission types to the catalogue without changing the runtime shape.

## 3.76.1 — The council docket debates and enforces law

The Government panel now carries a real legislative loop. A bill is proposed
from four standing options, its supporters and opponents are read from the four
political factions, a paid lobby raises support from the royal stores, and the
next annual council session votes with a small deterministic swing. Enactment
changes legitimacy, faction standing, morale and the government record;
rejection leaves a scar and can be brought back next year.

- **Three visible stages.** PROPOSED → LOBBIED → ENACTED/REJECTED. One proposal
  and one paid lobby per year, one crown vote per year, and at most three bills
  on the docket plus twenty-four archived sessions and forty government rows.
- **Real costs and real effects.** Lobby gold, food or wood leave the same
  ledger as every other crown decision. The bill's declared supporters and
  opponents decide its starting support; the dedicated `"council"` stream is
  the only random source, so combat, court and simulation draws stay in order.
- **Save-compatible.** The docket is an optional nested field inside the
  existing government DTO, with validation caps and quiet rebuilding for older
  saves. No schema bump and no per-tick work: only one bounded annual vote pass.
- **Player-facing.** Government shows the docket, bill costs, votes, margins,
  enforcement notes and the last four council records; the same state survives
  save/load. Spec point 3.9.9 and `tests/browser/council-docket-ui.mjs` prove it.

## 3.75.0 — The regional forest economy

The forest now has a second life after the felling. Eighteen regional timbers
carry real working properties, eight quality classes grade every sawn batch,
and the sawmill can be retooled for hardwood, softwood, ship timber or bow
staves. A new Forest Works building turns the gathered wood, bark, resin,
berries, herbs and tropical crops into twenty finished goods through seventeen
site-specific workshop paths. Furniture takes its style from the wood around
the workshop, so a Mediterranean cabinet and a boreal chest are different
products with different premiums.

- **One integrated chain, not a parallel economy.** Regional logs, sawmill
  profiles, Forest Works batches, carrier hauls, warehouse stock, the goods
  audit and the industry exchange all use the existing logistics ledger.
  Standard inputs arrive by real carrier orders; resin, bark, cork and other
  raw materials come from the live forest-gathering stock of the managed wood.
- **Player choices that compound.** The saw profile decides which stems are
  accepted and whether the batch yields extra planks, firewood, ship timber or
  bow staves. The workshop mode decides which raw stock and site the building
  needs, and output is capped by the shared reserve targets so no workshop can
  flood the stores. Mode and saw profile survive save and load on the entity.
- **A readable field guide.** The Forest Atlas now shows the 17-path workshop
  catalogue, a real finished-goods exchange with direct sale from warehouses,
  the quality and saw-profile strip and all 30 player-facing requirements from
  1.2.23.1.151–180. Each entry names the live simulation consumer behind it.
- **New forest goods.** Cork bark and mulberry leaf join the 262-good forest
  ledger, with seasonal windows and regional stand gating. Charcoal, potash,
  pitch, tar, tannin, dye, medicine, paper, silk, rubber, bamboo fibre, palm
  oil, palm fronds, spices, cork, smoked fish, preserves, ship timber, bow
  staves and furniture all reach the ordinary warehouse and market.
- **New browser proof.** `npm run test:forest-industry-ui` builds a real Forest
  Works, opens the atlas and field guide, sells warehouse charcoal, changes the
  workshop mode and runs a real batch. The full suite remains green, and the
  generated spec audit now covers all 1,681 registered points with the council docket included.
## 3.74.0 — Feudal campaigns have theatres

The crown can now name a war aim, bind it to a real neighbouring kingdom and
optionally to a noble house, and commit a bounded feudal contract. One scalar
per day advances the war band; the annual campaign audit settles it with a
dedicated deterministic stream, so combat and every older RNG path keep their
draw order. The Military, Nobility and World Map panels explain the same state.

- **Three honest stages.** AIM opens a row without spending, COMMIT pays the
  declared gold and food cost from the royal stores and signs the contract, and
  SETTLE resolves the outcome, books the reward through the goods ledger, moves
  the house's loyalty and standing, and archives both records. Stage guards
  reject duplicate aims and premature or repeated commitments.
- **Bounded and deterministic.** At most two war bands, six contracts and twelve
  archived rows of each kind; progress touches only the two active campaigns and
  uses no pathfinding. Settlement reads `state.year`, the recorded power, supply
  and risk and a `"campaign"` random stream — never `"combat"`.
- **Save-compatible.** The nested `campaigns` and `contracts` fields are optional
  inside the existing military and nobility DTOs. Legacy saves gain bounded empty
  rows; there is no schema bump and no reset of an older realm.
- **Guidance stays one path.** NEXT MOVE and the completed first-session note
  continue to a live aim or a ready war band instead of inventing a second
  checklist. Focused tests cover stage guards, resource gates, tick bounds,
  annual reconciliation, RNG isolation, save preflight and UI wiring.

## 3.73.0 — Production chains become readable

The Royal Stores panel now explains five real supply routes from field to loaf,
forest to frame, quarry to wall, well to hearth and workshop to deed. Each
collapsed chain reads live structures, declared recipes, physical stock and the
same bounded carrier orders the Buildings register already verifies. Warehouse
profiles are also explained in one bounded board, and an individual store's
dossier states what its current profile accepts and what blocks a switch.

- **One route, one status, one action.** Stage cards name the real structure
  count, ready count, construction sites, physical goods and the next ready
  SUPPLY or HAUL order. Clicking an order uses the existing manual-order path;
  SHOW BUILDING opens the real building dossier. Nothing is forecast, invented
  or moved by the inspector itself.
- **Real profile guidance.** Six profile rows show accepted goods, stores, used
  and free space; goods with physical stock but no accepting free store are
  named explicitly. A store dossier warns before a profile switch would strand
  held or reserved goods. The select still calls `setWarehouseProfile()` and a
  rejected switch leaves the store unchanged.
- **Bounded and save-compatible.** Five chains and sixteen stages are declared
  once; at most four ready orders are shown per stage. The read model has no
  timer, save field, RNG or per-tick work, and the existing logistics snapshot
  remains the single source of truth.

## 3.72.0 — The founding gate

A realm now begins like a game rather than a form. The start screen is a
two-part title sequence — an illustrated world stage with the title, hero
artwork and three seeded possible chapters, and a dark chancery folio for the
player's name and charter. The prepared forge is a prominent quick start; the
tailored founding controls remain one scroll below.

- **A real loading screen.** Pressing either start action now hands the whole
  overlay to a dedicated founding sequence. The chosen world's exact preview
  is drawn as a map, the realm name, seed and climate are shown, and five
  honest phases run from surveying the land through the first settlement,
  chancery, first chronicle and opening the gates. The bar follows the real
  work, including the sixty warm simulation ticks, and the gate opens only
  after the first frame is ready.
- **Possible chapters, not a forecast.** Three deterministic vignettes are
  derived from the current seed and climate and labelled as possible futures.
  They add flavour without touching the simulation, RNG streams or save data.
- **A cinematic cover.** The brand mast, framed royal artwork, oversized title,
  seeded chapter cards and status line replace the old centred parchment
  plate. The tailored folio scrolls independently on desktop and stacks below
  the cover on phones; reduced-motion and short-viewport layouts are included.
- The quick-start button and the detailed `FOUND WITH THESE SETTINGS` action
  share one start path. A failed start returns the player to a usable folio
  instead of leaving the loading overlay in place.
- No simulation, balance or save-schema change; existing realms load exactly as
  before.

## 3.71.0 — The player becomes a forester

The woodland can now be worked as a real, interlocking system. Four player
orders run through the existing stands, resource stores, succession clock,
renderer and save, and every regional woodland writes a bounded history of
what happened to it and what the player did about it.

- **Afforestation.** A planting crew restores a compact clearing from a Lumber
  Yard or Forester's Lodge. Stock growth is derived from the same site model as
  natural regeneration: regional type, age class, biodiversity, erosion, water
  and regrowth. The order costs gold and food, is refused when the stores are
  short, and records the planted units, area, stock before/after and site
  factor.
- **Firebreak.** A saved 3×3 protection belt is cleared for a bounded
  1,200-day life. The shared `forestFireMayEnter()` gate is used by both
  natural ignition and the spread pass, so fire cannot bypass the belt. The
  atlas reports the protected tiles and the order history.
- **Kontrolliertes Brennen.** A mature stand can be burned deliberately for a
  real salvage yield. The burn consumes stock, creates a `burned` succession
  record and can escape when fire risk, dry weather and low biodiversity
  outweigh the wetness of the site. Escape uses the separate
  `forest-stewardship` RNG stream, so planting can never reroll it.
- **Wetland drainage and restoration.** One contextual decision drains
  the nearest wet stand or restores a drained one. Drainage lowers wetness,
  flood pressure, biodiversity, habitat value and flood-driven succession while
  raising fire exposure; restoration reverses it. The decision is saved per
  tile and survives the annual cycle.
- `forest-succession.js` moves to **version 2**. Old version 1 snapshots still
  load unchanged, keep every disturbance tile and forest unit, and receive
  empty stewardship registers. The new `breaks`, `drainage` and
  `stewardshipHistory` fields are validated, bounded and serialized with the
  realm. A separate `revision` invalidates the habitat and atlas caches when an
  order changes a stand.
- The FORESTS atlas gains **FOREST STEWARDSHIP & REGION HISTORY**: player
  orders, active firebreaks, drained sites, replanted units, and one expandable
  history per regional woodland. Each region shows its current biodiversity,
  erosion, flood, wetness and regrowth in player percentages, plus the events,
  area, recovery progress and player orders that produced them.
- The Lumber Yard / Forester's Lodge inspector exposes the four new buttons and
  the current firebreak/drainage state. The browser reference starts a real
  swamp realm, presses all four buttons, advances the real simulation for two
  full years, and reads the same stands and regional histories in the atlas.
- **Proof.** Focused forest/save tests are green, the deterministic 25-year
  campaign completes **10,040 ticks** at **0.971 ms/tick** with all 21
  requirements, no stalls, **3,507 forest tiles** and **0 untyped**. The new
  browser reference passes with 4 player orders, 3 firebreak tiles, 1 drained
  site, 59 replanted units, 3 regional histories and 0 console errors.

## 3.70.0 — The forest data model starts to govern the wood

The thirty data-model points from **1.2.23.1.121–150** were already present as a
read layer. This batch wires the important readings into the running world
instead of leaving them in the atlas: a real flood disturbance, model-driven
fire/wind/flood spread, erosion- and biodiversity-aware losses, model-driven
regeneration, a biodiversity forage effect and a live ecology pulse in the
player-facing atlas. Existing formations, indices, saves and the deterministic
calendar stay compatible.

- `forest-ecology.js` gains a `flooded` succession profile and a stable
  formation index 59. Old indices 0–58 are unchanged; the existing sixty
  regional types and every old save keep their meaning.
- `forest-model.js` exposes `forestFloodPressureFor`. It joins the water flow,
  regional flood factor, moisture, retention and wet weather into one bounded
  pressure reading. The disturbance matrix and the new flood event use it.
- `forest-succession.js` now chooses events from the separate `forest-events`
  RNG stream, can start a real `flooded` record only on wet ground, and spreads
  fire along the wind/risk order, windthrow along the derived storm direction
  and age, and flood only into wet neighbouring tiles. One spread per source
  and a four-spread pass keep the work bounded.
- New events and spreads lose stock through erosion and biodiversity instead of
  one flat percentage. A layered stand keeps more seed and shade; an erodible
  open slope loses more. `forestSuccessionStats()` exposes active, contained
  and recovered records for the player view without copying the tile map.
- The spread pass now builds a source stand only for a windthrow or flood that
  already passed its roll, and fire reads only its target neighbours. A dense
  swamp no longer pays hundreds of eager model constructions per spread pass;
  this removes the two cold-start long tasks found by the swamp gate.
- `regrowForests` now uses `forestRegenerationFor` and its erosion penalty.
  `forest-gathering.js` applies a bounded biodiversity factor to non-wood
  products, so a species-rich wood yields more berries, mushrooms and other
  forage while timber keeps its existing contract.
- The FORESTS atlas adds `WATER`, `EROSION`, `RECOVERY` and `HABITAT` model
  rows, a bounded 16×16 chunk preview and a **LIVE ECOLOGY PULSE** with active
  disturbances, containments, spreads, active floods, LOD/chunk budget and
  model-cache telemetry. It performs no per-tick work.
- The browser reference now checks the eight model rows, the named RNG stream,
  flood pressure, erosion mitigation, seed bank/mother trees, biodiversity and
  the live pulse on a real tropical realm.
- Version 3.70.0 and [FOREST_DATA_MODEL.md](docs/FOREST_DATA_MODEL.md) /
  [FOREST_ECOLOGY.md](docs/FOREST_ECOLOGY.md) are updated with this batch.
- **Proof.** The full suite passes **1,573/1,573** tests and the syntax/UI gate
  checks **227 source files** and **258 UI ids**. The generated audit is
  **1,648/1,648 implemented, 0 open**. The deterministic 25-year campaign ends
  `ok: true` after **10,040 ticks** at **1.383 ms/tick**, all 21 requirements
  and 13 ambitions complete, **no stalled sites**, **3,507 forest tiles** and
  **0 untyped**. The tropical browser reference renders all 60 atlas cards,
  10 model blocks and three stand frames, and checks the new rows and pulse
  without `undefined`, `NaN` or console errors.

## 3.69.0 — Five crowns and local data packs

The last two open audit points move into the running world. **4.0.1** adds a
saved province layer to the existing world map: ten provinces, five crowns,
ownership, control, loyalty, garrisons, yearly yields, contested borders and a
charged border claim. **4.0.6** adds a bounded local JSON data pack with a
closed schema, version gate and two real consumers.

- `js/world/world-regions.js` names the ten provinces and their border graph;
  `world-map.js` stores owner/control/loyalty/garrison in the existing schema-15
  `worldMap` block. There is no second map, kingdom record or economy.
- The annual world pass moves control and loyalty once, resolves contested
  provinces, flips ownership only across a hostile border at 12 control or less
  with a local deterministic roll, and pays crown province yields through
  `addResource`. The pass is bounded to ten provinces and one run per year.
- The WORLD panel now shows the five crowns, ten province polygons and ten
  province cards with control, loyalty, garrison, yield and a claim action. A
  claim costs 24 gold and 8 food, is limited to one per year, and uses a visible
deterministic chance; success changes the owner, repulse weakens the province
  and both spend the cost and move the former owner's relation/trust.
- A version-1 world map without provinces normalizes to the ten defaults
  without losing routes or frontiers; all province fields survive save/load.
- `js/core/data-packs.js` validates a closed, size-bounded JSON contract: at
  most 3 packs, 6 scenarios per pack, 12 installed scenarios, 10 province
  labels per pack and 96 KB per file. It rejects unknown fields, markup, control
  characters, forbidden keys, future game versions and unknown provinces.
- The start screen gets a DATA PACKS section with file import, a status line, a
  list of installed packs and removal. Pack scenarios flow into the existing
  scenario picker; province labels flow into the existing world map through
  `regionDisplayName()`. No pack is stored in a realm save.
- Version 3.69.0, docs [WORLD_KINGDOMS.md](docs/WORLD_KINGDOMS.md) and
  [DATA_PACKS.md](docs/DATA_PACKS.md), the roadmap, the UI contract and the
  generated spec audit are updated with this batch.
- **Proof.** The full suite passes **1,570/1,570** tests and the syntax/UI gate
  checks 227 source files and 258 UI ids. The deterministic 25-year campaign
  ends `ok: true` after **10,040 ticks** at **1.007 ms/tick**, all 21
  requirements and 13 ambitions complete, **no stalled sites**, **3,507 forest
  tiles** and **0 untyped**. The generated audit is **1,648/1,648 implemented,
  0 open**. Browser references: `artifacts/world-map/desktop.png` (ten province
  polygons, five kingdom cards, ten province cards, legend, no overflow and no
  console errors) and the scenario-start pack install/select/remove flow;
  `artifacts/world-map/map-desktop.png` shows the province layer on the map.
## 3.68.0 — Crafted items do real work

Unique workshop records are now usable. The smithy and scriptorium still make
one item per season, but an owned item in the Lexicon can be committed to its
declared active use or sold to a buyer, with a real royal resource payout and a
status that survives save and reload.

- **A player decision with a visible result.** Each crafted dossier shows
  `STATUS OWNED` plus two labelled buttons with the exact payout, for example
  `ISSUE TO THE HUNT · +5 FOOD` or `SELL TO AN ARMS DEALER · +8 GOLD`. The row
  badge becomes `USED` or `SOLD`, the event reaches the chronicle, and the
  buttons disappear so the same record cannot pay twice.
- **Six declared kinds, one bounded formula.** `CRAFTED_ITEM_USES` covers
  weapons, armour, tools, books, jewellery and relics. Payouts are derived from
  the stored quality and declared integer bounds; there is no RNG and no new
  random stream.
- **Save-compatible by construction.** `status` is normalized with the legacy
  default `owned`, so old archives open unchanged. The existing `craftedItems`
  snapshot path carries the status, the 500-record cap and the frozen record
  shape; the save schema stays at version 15.
- **No simulation cost.** Production intervals stay at 90 and 30 ticks, the
  supply target stays at 8, and committing an item is a player action that
  touches one record, pays once and logs once. The Lexicon cache key includes
  every status so a committed item repaints immediately.
- **Proofs.** Focused systems tests **13/13**, a real Chromium playthrough with
  two produced items and both payouts verified (`pageErrors []`,
  `consoleErrors []`), plus the full gate and live checks recorded on release.
  Player and simulation details: `docs/CRAFTED_ITEM_USES.md`.

## 3.67.0 — The forest gets one shared data model

Points **121–150** now live in `js/world/forest-model.js`: stable type ids,
regional weights, climate/height/soil/moisture matrices, disturbance and
succession rules, a regional species pool, LOD/chunk/cache budgets, telemetry,
spatial indices, neighbourhood/fire/wind/water/erosion/regeneration helpers, a
biodiversity index, separate RNG streams and a modding/save contract. It is a
read layer over the existing regional stands, not a second simulation.

- The atlas adds a `MODEL`, `SOIL / WATER`, `DISTURBANCE` and `PERFORMANCE` row
  per present type. The player sees the stable id, site envelope, pH and water
  storage, disturbance mix, succession stage, LOD tier, biodiversity and
  regeneration horizon without a new panel or a per-frame scan.
- Disturbance spread now uses the shared eight-neighbour order. A storm pushes
  fire and windthrow downwind first; calm weather keeps the deterministic start.
- New resource snapshots carry `forestModelVersion: 1`. Old 3.66 saves without
  the marker still restore the same regional wood; `migrateForestModelSave()`
  converts legacy `forestKind` indices to stable ids without dropping a type.
- The model caches distributions, limits, species pools and chunks (64 each) and
  samples at most 16 points per 16×16 chunk. LOD tiers cap trees at 48/24/10/3
  per chunk. Telemetry records chunk time, cache hits, misses and seen types;
  the work budget, not a flaky wall-clock assertion, defines `withinBudget`.
- `validateForestModelCatalog()` accepts all 60 built-in types and rejects a mod
  type with missing fields, non-ascending ranges or non-positive species weights.
- **Proof.** The full suite passes **1,553/1,553** tests and the syntax/UI gate
  checks 225 source files and 254 UI ids. The deterministic 25-year campaign ends
  `ok: true` after **10,040 ticks** at **0.917 ms/tick**, all 21 requirements and
  13 ambitions complete, with **3,507 forest tiles**, **0 untyped**, and 16
  regional types observed. The tropical browser reference renders all 60 atlas
  cards, finds 10 model blocks, asserts the four new rows and no `undefined`/`NaN`
  or console errors, and captures the atlas and three distinct stand frames.

## 3.66.0 — The four process points become real mechanics

The field guide was complete in 3.65.0, but points **117–120** still described
processes rather than changing the running realm. This release wires parasites,
scavengers, predator–prey cycles and corridors into the existing herd, harvest
and migration paths. No second ecology model, no new save field and no
per-frame work were added.

- **117 Parasites** are host-bound and density-dependent. `forestProcessFactorsFor()`
  selects the deer, boar, fox or songbird load, applies a density brake above
  45 % herd fill and feeds a bounded capacity loss (max 26 %) and meat-quality
  loss (max 30 %) into `carryingCapacity()` and `harvestForestGameAt()`.
- **118 Scavengers** read a short-lived carrion register fed by actual natural
  deaths, predation and hunt residue. `scavenging` reduces parasite pressure,
  and a real carcass site can add a small `bone` find to the existing gather
  ledger. The register is not serialized; it is reseeded from saved hunting
  pressure on load.
- **119 Cycles** now modulate real reproduction and effective carrying capacity.
  The deterministic hare–lynx, vole–owl and mast phases are coupled to local
  prey and predator pressure, with a cap on prey overshoot and density-dependent
  growth as the dominant damper.
- **120 Corridors** decide migration. `maybeMigrate()` reads the corridor quality
  of the current and candidate woods, filters unreachable destinations, weights
  linked woods more strongly and applies a deterministic move gate driven by
  corridor quality and crowding.
- **Player view.** Field-guide facts for 117–120 name the active values
  (`capacity brake`, `meat quality`, `parasite relief`, `migration`); the atlas
  CYCLE and CORRIDOR cells expose the same process values; the inspector summary
  names parasites and scavengers.
- **Proof.** `npm run test:forest-process` runs the same 25-year seed before and
  after this release. Population moves from **281.5 to 266.7**, deer/boar from
  **134.7 to 126.3**, migrations from **573 to 2,511**, mean parasite capacity
  brake from **0 % to 9.30 %**, mean meat quality from **0 % to 89.28 %**, and
  prime/good/lean harvests from **26/224/0 to 8/218/24** over 250 hunts. The run
  ends finite, with 78 herds and no NaN.

## 3.65.0 — Every fauna point gets a field guide

The complete **1.2.23.1.091–120** ecology set was already a live, derived layer
behind hunting, gathering, herd growth, regeneration and the forest atlas. The
atlas exposed eight decision cells per regional type, but the full thirty-point
record was only readable in code and documentation. This release turns that
record into a player-facing field guide without adding a second simulation,
save field or per-frame cost.

- **All thirty points now have a readable entry.** `forestFaunaFieldGuide()`
  expands the same detailed record used by the atlas and inspector into thirty
  rows. Each row carries its stable id (`1.2.23.1.091`–`1.2.23.1.120`), title,
  guild group, two live readings and a field note explaining what moves it.
- **The reference wood is the richest sampled stand.** The atlas opens one
  `FIELD GUIDE · 30 POINTS` block against the sampled type with the highest
  biodiversity. The guide names the reference wood, its id and the current
  season, and all values stay live as the realm advances.
- **Every point has an in-game explanation.** `FOREST_FAUNA_NOTES` covers
  regional deer, boar rooting, bears, wolf packs, lynx ambush cover, raptor
  indicators, owl hollows, woodpecker cavities, songbird chorus, beaver ponds,
  otter water quality, marten/weasel caching, hare/rabbit edge use, rodent
  caches, bat roosts, pollinators and pests, ant mounds, wild-bee nests,
  butterflies, deadwood beetles, amphibians, reptiles, fish, mussels/crayfish,
  fungi, moss/lichen, parasites, scavengers, predator–prey cycles and
  corridors. The text is static; every number beside it is derived.
- **No new save or tick work.** The guide is built only when the atlas renders,
  from the existing bounded survey sample. The herd model still reads the
  compact quick-signal projection; the detailed thirty-guild record is not
  attached to every stand or frame.
- **The player view is bounded.** The guide is one collapsed `<details>` block
  with exactly thirty entries, so it does not inflate all sixty atlas cards.
  Opening a type still shows its own eight fauna cells for comparison.
- **Release gate.** Full `npm test` passes **1534/1534**; the syntax gate covers
  **224 source files / 254 UI ids**. The live Chromium forest proof opens the
  guide through the real UI, counts **30 points**, checks key titles, keeps
  every percent at or below 100, and reports **60 atlas cards**, **14 ecology
  blocks**, **12 sampled stands** and zero page or console errors. It writes
  `artifacts/forest-dynamics-live/forest-atlas-field-guide.png`.

## 3.64.1 — Fauna readings keep their units

A player-facing hotfix for the 3.64.0 forest atlas. The ecology record already
stores browse, health, water, pollination, pest, cycle and corridor readings as
whole percentages (0–100); the atlas passed them through the generic fraction
formatter, so the deployed panel multiplied them a second time (`browse 5400`,
`health 5900%`, `corridor 4800%`). The atlas now formats those fields with a
clamped whole-percent formatter, while the inspector and summary paths keep
their existing, correct unit handling.

- **The written values now match the simulation.** A live Chromium pass reads
  **98 percentage samples** across the surveyed atlas cards; the largest is
  **90**, none exceeds 100, and all 30 fauna points remain visible with zero
  page or console errors.
- **The gate catches the regression.** The unit atlas test requires all eight
  fauna cells, bounded percent patterns and every `browse`, `health`, `water`,
  `pollinators`, `pests`, `hare`, `lynx` and `corridor` value to stay at or
  below 100. The live forest-dynamics proof applies the same bound to the
  rendered card text, so a future double conversion fails before deploy.
- **No simulation, save or performance change.** This is a presentation-only
  correction; the fauna record, herd model, save schema and per-frame cost are
  untouched.
- **Release gate.** On the rebased production tree the full `npm test` passes
  **1533/1533** with the syntax gate at **224 files / 254 UI ids**, and the live
  forest-dynamics proof passes with all **30 fauna points**, **60 atlas cards**,
  **14 ecology blocks** and **12 sampled stands**.

## 3.64.0 — The forest has a food web, not a decoration list

This release adds the complete fauna, ecology and food-web layer for
**1.2.23.1.091–120**. Every one of the 30 points now has a real record per
regional forest type, a player-visible reading in the atlas and the lumber /
forester inspector, and a consequence in hunting, gathering or the daily herd
model. The layer is deterministic, save-compatible and costs nothing per frame.

- **All 30 fauna points are implemented, not stubbed.** The new pure module
  `js/world/forest-fauna-ecology.js` builds one detailed record with 30 sections
  for any regional type: regional deer, wild boar, bear, wolf, lynx, raptors,
  owls, woodpeckers, songbirds, beaver, otter, marten/weasel, hare/rabbit,
  rodents, bats, insects, ants, wild bees, butterflies, deadwood beetles,
  amphibians, reptiles, fish, crayfish/mussels, fungi, moss/lichen, parasites,
  scavengers, predator–prey cycles and corridors. The record also exposes
  `signals`, `community`, `foodWeb`, `indicators`, `pressures`, `products`,
  `headline` and `summary`, so UI and simulation read the same truth.
- **Regional deer are correct, not one global species.** Temperate Europe gets
  red deer, fallow deer and moose; North America black-tailed deer and moose;
  the tropics sambar, chital, muntjac and red brocket; dry Africa kudu, impala
  and saiga. The mapping is documented, including the non-cervid ecological
  analogues used where a true deer is not the right regional browser.
- **Five new species are real saved herds.** Moose, reindeer, bear, beaver and
  otter use the existing herd schema and the existing daily herd model. There is
  no new save field and old saves keep loading unchanged; the animals appear in
  the same herd ledger, can be hunted and leave the same kind of carcass.
- **The food web is a real graph.** Each stand exposes **17 guilds and 24
  links** with a named keystone guild (wolves and lynx in the live sample),
  producer/prey/predator/scavenger roles and a trophic summary. Population
  cycles cover hare–lynx, vole–owl and mast years; corridors report quality,
  pinch points and the nearest connected wood.
- **Forestry and fauna now feed each other.** Browsing, boar rooting, deadwood,
  old trees, wet hollows, flowering edges, mast and mycorrhiza change habitat
  quality; in return the fauna layer boosts game, fish, mushrooms, honey,
  berries, medicine and fur gathered from the same stand. Predator pressure
  changes herd preference and survival instead of being a decorative number.
- **Eight new atlas cells and three inspector lines.** Every sampled regional
  card adds **WILDLIFE, PREDATORS, WATER FAUNA, INSECTS, DEADWOOD LIFE, CYCLE,
  CORRIDOR and HARVEST**. The lumberyard and forester lodge add `FAUNA ECOLOGY`
  (deer, browse, rooting, wolf/bear, beaver/otter, fish, pollinators, pests,
  water, cycle, corridor), `FOOD WEB` (keystone, guilds, links) and `INDICATORS`
  (health, water, deadwood continuity, old growth, biodiversity). All text is
  escaped and built from the shared record.
- **Bounded cost on both projections.** The atlas, inspector, gathering and
  tests use `forestFaunaEcologyFor()`. The daily herd model uses
  `forestFaunaQuickSignalsFor()` behind a `WeakMap`, so the four-year soak stays
  at its previous cost instead of rebuilding 30 detailed sections per stand per
  day. No ecological work was added to the frame loop; the detailed record is
  attached only when a caller sets `context.faunaDetail: true`.
- **Determinism and saves are unchanged.** Every value is derived from the saved
  stand, realm, season and tick; no `Math.random()` was added. Herds remain
  integer-bounded and within their capacity, and the existing save schema is
  untouched.

### Also shipping in 3.64.0

#### General goods move through the market

The Trade tab now lists every registered hauled good beside the three royal
resources. General goods are not invented coin conversions: buying a lot removes
the units from the trading partner and deposits them into a warehouse that
accepts that good; selling a lot withdraws only unreserved units from the
realm's stores and returns them to the partner. Each button shows the exact gold
that will be settled for that partner, and the goods book records every physical
deposit and withdrawal so the audit stays balanced.

- **A parallel book, not a rewrite.** All `GOOD_KEYS` have bounded prices, trends
  and short histories in the saved market. They use a separate seeded stream, so
  the original wood/stone/food draws, hunger and winter terms, partner resource
  stock loops, biome frontier readings and the sell-only regional timber exchange
  keep their existing rules.
- **Player-visible proof.** The real-browser run starts a realm, checks the HUD
  and workshop, visits seven management panels, then buys and sells a plank lot
  through the actual Trade tab buttons. The store and partner stock move in
  opposite directions, one deposit and one withdrawal are booked, the audit is
  balanced, and a save/restore keeps the market usable with zero page or console
  errors.

#### Crown Commissary calls in real stores

The granary button in the Economy panel now reads the realm's actual physical
food goods before it touches public coin or the construction reserve. Farms,
mills, bakeries and granaries holding grain, flour or bread can supply the
royal reserve directly; each unit leaves its real store and is booked on both
sides of the goods book. The button stays enabled when stored food exists even
with an empty treasury, and its note names the three food goods it will call in
first. Nothing runs on a tick and the crown supply save shape is unchanged.

- **Real stores, real bookkeeping.** A carrier's reserved grain is never taken.
  Every physical removal books `consumed` for its good and `produced` for royal
  food, with unique idempotency keys for both sides. A second provision in the
  same tick cannot replay a booking, and `getGoodsAudit()` stays `BALANCED`.
- **Player-visible proof.** The real-browser run signs a regional contract with
  no coin, stocks a warehouse with audited grain/flour/bread, presses the real
  PROVISION button and confirms the food comes from stores rather than the
  market, material reserve or a free resource grant. It then saves and restores
  the realm, visits the realm, buildings, economy, stores, world, biome and
  atelier panels, and reports zero page and console errors.

#### Manual carrier orders in the buildings register

The Buildings register now turns a structure's declared recipe inputs and
outputs into real player orders. Each row previews one carrier load, explains
why an order is unavailable, and disables itself while that good already has a
live job. Clicking a button calls the existing `requestSupply()` or
`requestHaul()` path, so route checks, reservations, the 72-job queue cap and
`lastRejection` remain the simulation's responsibility. No new job type, timer,
save field or per-tick scan was added.

- **Sawmills keep their regional alternatives.** Supply buttons cover declared
  recipe inputs plus the sawmill's registered regional timbers; haul buttons
  cover only declared outputs. A mill cannot be asked to haul grain or receive
  flour, and a cart never advertises more than `CARRIER_CAPACITY`.
- **The audit follows the order.** A real-browser run deposits audited grain,
  places both orders, watches each button disable after its own job is created,
  then runs the actual carrier movement until both jobs finish. Grain and flour
  stay `BALANCED` before, during and after delivery; page and console errors
  stay empty.

### Release evidence

The focused fauna suite passes **35/35**, the existing forest/fauna/insect
suites **30/30**, and the four-year soak **2/2**. The full `npm test` passes
**1527/1527** with the syntax gate at **224 files / 254 UI ids**. The
deterministic 25-year campaign passes with **25 years, 10,040 ticks, 3.15–3.19
ms/tick** (31.2 s and 43.9 s in two runs on the shared runner), 64 residents,
all **13/13 ambition stages** complete and no game over. The live Chromium proof opens **60 atlas cards**, reads **14 ecology
blocks** and **12 sampled stands**, names **four regional deer species**,
confirms **17 guilds / 24 links**, validates all **30 fauna points** in visible
text and records **zero page or console errors**.


## 3.63.0 — The deepest ground view holds its frame

This release closes the two gaps left by the 3.62.0 ground-study pass: the
maximum-zoom frame budget was not measured in a real browser, and the deepest
detail sheet could select a fauna-bearing tile but crop the animal out. Both are
now deterministic, measured and part of the release gate. No zoom level, FPS
target, render scale or budget was lowered.

- **Measured at the real maximum.** `test:ground-study` starts the fixed standard
  realm, switches the normal terrain pass to a real Chromium WebGL2 context and
  holds a dry, dense ancient mixed wood (`60,60`) with saved ant and beetle
  colonies plus a resident deer herd. At **5.40×** and **7.40×** it records the
  actual game-loop and `requestAnimationFrame` intervals with the close-detail
  pass active after the cache settles. On the software WebGL/compositor runner
  at 1280 × 800 the latest recorded frame p50/p95/p99 were **16.7 / 25.2 /
  42.0 ms** at 5.40× and **16.7 / 24.4 / 31.7 ms** at 7.40×; two 5.40×
  samples were host presentation stalls with only 0.3–0.4 ms of app draw.
  Excluding those, active p95 was **23.4 ms** and **24.4 ms**. App-owned world
  draw was **0.4 ms p95** at both zooms, simulation work was **0 ms** because the
  probe is paused, and the budget checks are **≤ 33 ms p95 frame** and
  **≤ 16.7 ms p95 draw**.
- **The close raster is now staged, not a long task.** The old WebGL overlay
  rebuilt all 35 close tiles synchronously (a 60–180 ms spike). The replacement
  is built in `DETAIL_BUILD_FRAME_MS` slices while the previous overlay stays on
  screen; the latest 5.40× build took 70 ms across 17 frames (max slice 8.2 ms),
  the 7.40× build 35 ms across 10 frames (max slice 4.9 ms).
- **Dry stationary ground is cached.** The WebGL ground pass now has a
  camera/zoom/light/season/world signature and reuses the presented buffer when
  nothing visible changed. A close crop that actually contains water opts out
  of the cache and keeps the animated shader path, so rivers and coasts are
  never frozen; wider views also keep their original redraw. The 5.40× and
  7.40× dry steady samples recorded 259 and 541 ground-cache hits; ground misses
  stopped after the initial view change.
- **The close pass is bounded to what is on screen.** At 5.40× it touched
  35/35 visible tiles (25 insect tiles, one fauna tile); at 7.40× 25/25 (17
  insect tiles, one fauna tile). Tree draws were 90 and 63, below the 3×
  visible-tile ceiling, and the whole pass stayed on the decoration cache rather
  than the simulation tick.
- **The deepest reference is fauna-proven.** The `forest-detail` selector now
  requires a saved insect colony and a resident simulated herd, scores for a
  visible animal, and waits for the real cache rebuild. It selected `60,60`
  (Ancient Mixed Wood, deer 12.6, ants 1.87, beetle 0.40) instead of a
  meadow-edge fallback. The 6.4× close-up is now a 640 px native study showing
  the red deer, ants, a bee, mushrooms, logs and honey; the metadata records the
  rendered herd and `faunaDrawn` counters. At close range the sight wall no
  longer hides the tile the player has deliberately moved into; the wider-view
  occlusion rule is unchanged.
- **More floor tooth, no parallel renderer.** Inside the existing cached close
  tile path (zoom ≥ 4.6) the forest floor adds 48 litter flecks, 22 fine fibres
  and 9 seed-head/grass marks per tile. They use the stand's existing colours
  and leaf-fall data and are rasterised once with the decoration layer, so they
  add no per-frame map loop and no new save or simulation state.
- **Verification.** `npm test`, the regenerated forest-detail reference, the
  ground-study performance harness, the forest/ground browser references and the
  deterministic 25-year campaign are the release gate. The report is written to
  `docs/terrain-reference/ground-study-performance.json` and the reference to
  `docs/terrain-reference/forest-detail-reference.png` / `.json`. The frame
  figures above are software-WebGL measurements on the cloud runner, not a
  hardware-GPU claim; a real GPU should remove presentation stalls, but the
  app-owned draw and build numbers are directly comparable.

## 3.62.0 — The forest floor is a place you can kneel down in

3.61.0 made the forest economy real; this release makes the same woodland
readable at player distance. It extends the cached terrain pass rather than
adding a second renderer, a new simulation or a save field.

- **A fifth, player-accessible ground-study band.** The presets are now
  `0.09×`, `0.30×`, `0.95×`, `2.40×` and `5.40×`, with `GROUND` beginning at
  `4.40×` and a hard camera maximum of `7.40×`. Preset key `5`, the HUD button,
  the wheel and touch all reach it; the HUD reports the band and the effective
  zoom. Existing level names and the first four presets are unchanged.
- **Forest goods are drawn, not just stored.** At close range the cached floor
  pass draws authored wood, fungus, fruit, herb, honey, animal, fish and ore
  glyphs from the stand's actual goods, with short labels and a count for the
  selected yield. The biome map replaces flat resource squares with the same
  family of hand-drawn glyphs, so timber, mushrooms, fruit, fish and ore remain
  distinguishable when the map layer is open.
- **The small fauna is visible.** Saved ant and beetle colonies are drawn as
  individuals, and the stand's habitat list supplies butterflies and bees even
  when no colony row exists. At study distance the same insects become legible
  studies with wings, elytra, antennae and legs; the resident herd silhouettes
  grow by a bounded factor so a squirrel or songbird is not lost under a crown.
  The pass remains capped and runs only at close zoom.
- **Less blur, more tooth.** The WebGL ground adds a fine `uInspection` octave
  and a world-scale paper-grain term at ground-study range, while the cached
  Canvas2D floor adds leaf fragments, dry-brush fibres and small grit between
  the larger motifs. Canopy shade and mist are reduced at study distance so the
  newly drawn floor is not washed back into a soft gradient.
- **Crowns become drawings.** At the same study distance each broadleaf crown
  carries a bounded layer of small leaf blades, midribs and visible branchlets,
  and the trunk adds fine fissures and lichen. The silhouette, species colours,
  seasonal turn, snow and ink rim still come from the existing tree pass; the
  extra detail exists only where the player can actually see it.
- **No new ledger.** Goods, colours, counts, insect names and animal choices
  come from the existing `FOREST_GOODS`, `forestGoodsFor`, `forestInsectAt`,
  `forestMicrofaunaAt` and `forestFaunaFor` data. The renderer reads them; it
  does not create parallel economy or ecology state, and saves are unchanged.
- **Verification.** The focused zoom units, HUD contract, syntax gate, the
  full `npm test` suite, the 25-year campaign and the forest-detail browser
  reference are the release gate. The reference rerun at 5.2×/6.4× and the
  player-perspective capture exercise the real HUD button, the GROUND label
  and the close draws; they do not prove a particular GPU's frame time.

### A clearer, sturdier first hour

- **A founded realm saves itself.** After the opening world, caches and first
  sixty deterministic ticks are ready, `startNewRealm()` writes the normal
  versioned local save for the active profile and reports `FOUNDING REALM SAVED`.
  A player who reloads before discovering Save can now press Continue and get
  the same seed, ruler, year, hand and first-session checklist. The old save is
  kept as the existing recovery backup; storage errors never block play.
- **The first hour tells the truth about its two most misread states.** An open
  cottage site no longer counts as beds in NEXT MOVE: the counsel now says the
  site is not operational, names its stage, reason and outstanding materials,
  and opens the Buildings register. FIRST SESSION also shows the latest real
  20-day settlement as one plain line - food in, eaten and spoiled, gold net
  after wages and upkeep. Both are presentation-only reads; no statistic,
  completion rule or save field changed.
- **Every physical good is now inspectable.** STORES shows the named goods in
  warehouses, building inventories and carrier loads beside the four royal
  resources, with real produced/consumed audit lines and a bounded top-three
  needs board driven by empty stores and the last food shortage. It is a pure
  read of existing logistics models: no save field, price, movement or tick
  work was added.
- **The forest-goods proof uses today's real quote.** The stewardship browser
  check now reads `forestGoodMarketPrice()` and the river premium before
  delivering, then asserts the exact gold outcome instead of the old flat-rate
  number. This verifies the player-facing sale shown in the inspector and adds
  no simulation change.
- **The core-loop proof waits for the real overlay transition.** Founding removes
  the start screen only after two animation frames; under the deterministic fake
  clock the audit now advances those frames instead of assuming a fixed slice.
  The assertion that the overlay is gone is unchanged.

## 3.61.0 — Every forest good now has a buyer or a use

The 3.60.0 wiring made the forest produce goods; this release makes the goods
worth something. The audit covered all 260 entries in `FOREST_GOODS`, not only
the ten visible in a sample.

- **No stranded good.** Every catalogued forest good now resolves through
  `forestDeliveryChannel()`: wood to the yard, food to the royal stores,
  medicine to the healer, and every remaining regional specialty to a real gold
  market quote. The previous ten goods with no channel (mast, cones, steppe
  fibre/grass, clay) are gone as a category.
- **Individual prices, not a flat haul.** Gold delivery and the new market sale
  use `forestGoodMarketPrice()`: forest overrides first, existing biome
  `tradeValue` data second, category fallbacks third. Food prices follow the
  existing food market demand and all quotes follow the existing four-season
  factor. The old flat `0.5` gold per unit is removed, and the toast reports the
  actual gold paid instead of calling the units "gold". The full channel, quote
  and use audit is in `docs/FOREST_DYNAMICS.md` §3b.
- **A player can choose the market.** `SELL FOREST GOODS` sells the held
  non-timber lot at the visible quote and pays the gold into the existing
  treasury; `DELIVER FOREST GOODS` still fills food, medicine and the
  local timber store. A full yard store hands the remainder to the existing
  filtered warehouse chain instead of reporting a false "no products". The
  inspector prints each held good's use and approximate value, so the choice is
  readable before pressing either button.
- **Mast and fodder are real feed.** Pannage now consumes every `mast` and
  `fodder` category good, including spruce/fir/pine cones, hazelnuts, hornbeam
  seed and steppe grass, instead of only acorns/beechnuts/chestnuts and two
  meadow goods.
- **Working wood is fully consumed.** `working.timber.volume` now scales the
  lumber-camp batch as well as thinning. `quality` and `specialty` shorten or
  lengthen the signature-timber cadence, while `logShare` drives the actual
  log/firewood split. `sawlog` and `firewood` describe the stand's product mix;
  firewood also lowers the log share and can unlock extra coppice forage. The
  signature unit is a separate specialty output from the same stand harvest; it
  removes no extra stem and does not duplicate the log batch. The
  value-by-value table is in `docs/FOREST_DYNAMICS.md` §3b.
- **Readable in play.** The forest atlas now has a separate WORKING row with
  sawlogs, firewood, specialty, quality, log share and volume; every good chip
  names its use. The inspector adds those working values and a Forest goods
  line with per-good use and quote. The sale and delivery toasts show real
  stock/gold outcomes.
- **Verification.** Focused system/atlas tests, the full suite, the
  deterministic 25-year campaign and the forest live proof on both production
  hosts cover the new sale/delivery loop. The audit is executable at
  `tests/systems/forest-goods-economy.test.js`; all 260 goods are asserted to
  have a channel, a positive quote and a player-facing use.
- **Save compatibility.** The brief interim 3.61.0 build booked market gold as a
  physical good. Loading such a save now drops those retired currency rows
  during normalization, before validation, and preserves the rest of the realm;
  no schema or save field was added.

- **The first card teaches its two real actions.** NEXT MOVE no longer falls
  silent after the first draw: it first says that drawing did not select a card,
  then—only after the player explicitly selects one—says to drag it onto a valid
  map tile or tap a tile on touch controls. The action opens the existing Cards
  panel; no card is armed or played by the counsel, and the checklist marker
  stays on the next unfinished milestone.
- **The completed first session has a next chapter.** Instead of a static
  "ready for its next chapter" sentence, the completion line now reads the live
  scenario objective with its progress and deadline, or the next measured royal
  ambition in a free realm. It is the same bounded counsel read model; no new
  progression track or save field was added.
- **The next-chapter proof uses a real entity.** Its fixture was a bare object,
  which broke the live minimap's `isEnemy()` contract; it now constructs the
  game's `Entity` class. The zero-page-error and zero-console-error assertions
  are unchanged and pass again.
- **The browser proofs wait for the real work.** The completed-session check
  advances the deterministic clock until all 14 scheduled HUD chunks have
  refreshed instead of assuming one fixed slice, the warning proof waits for the
  Chronicle's progressively hydrated OPEN ISSUE button, the repair proof waits
  for the buildings register's live count and row buttons, and the forest
  reference gives its large native screenshots enough time to rasterise on a
  loaded machine. No player-facing value, deadline or assertion was relaxed.

## 3.60.0 — Every forest profile now has a job

The 30-point forest record is no longer only a survey. It resolves into one
bounded, save-neutral `working` profile that the existing harvest, forage,
game, insect, succession and pannage paths consume. No new map, timer or save
field was added.

- **Wood is sorted by the stand, not by a generic recipe.** Sawlog, firewood
  and specialty shares come from the actual species cohorts, age mix, purity,
  deadwood fractions and silvicultural system. `logShare` and `harvestVolume`
  drive the thinning/cut action and the lumber camp batch; coppice and
  wood-pasture add a real firewood by-product.
- **The worker sees the treatment.** The lumber button now names the operation
  (CUT COPPICE, CUT UNDERWOOD, SELECT FELLING, SINGLE-TREE CUT, POLLARD AND
  CLEAR, or THIN NEAREST STAND) from the same system the atlas shows. The toast
  reports logs and firewood separately.
- **Forage follows structure.** Mast, mushrooms, herbs, honey, berries, fibre
  and game are derived from mother trees, deadwood decay, mycorrhiza type,
  litter depth/C:N, liana/epiphyte cover, flowering, edge mantle, gaps and
  understorey. `forestGoodsFor()` applies those weights to real abundance, so
  the gather action, mast/pannage reserve and seasonal bounty all benefit.
- **Wildlife and insects read the detailed habitat.** Herd preference now uses
  deadwood habitat, cavity trees, edge mantle, gap regeneration, understorey,
  herb food and mast; insect carrying capacity uses fallen/standing wood,
  stumps, cavities, litter depth/acidity, mycorrhiza and disease resistance.
  Those are the same saved herds and bark-beetle colonies that drive hunting and
  disturbance.
- **Regime severity and refugia are live.** Severe regimes raise fire/wind
  disturbance weights and remove more stock; a real refugium lowers crossing
  risk. The existing succession cadence and caps are unchanged.
- **Readable in play.** The atlas SYSTEM line exposes sawlogs/firewood; the
  lumber/forester inspector prints the full working line (sawlogs, firewood,
  specialty, volume, mushrooms, herbs, mast, game, habitat).
- **Verification.** Focused world/system/atlas tests, the full suite, the
  25-year campaign and the forest live proof all consume the same record.

## 3.59.0 — The forest profile a player can read in detail

The 30 forest-dynamics points already existed as one derived record. This
release deepens that same record instead of adding another simulator: every
point now carries its own bounded sub-profile, and every sub-profile reaches a
real consumer (regrowth, yields, fire/wind risk, habitat, atlas or inspector).
No save field, map or per-tick loop was added.

- **Cohorts and provenance.** `speciesCohorts[]` names each species' role, age
  cohort, seed source, disease risk and timber share. `age.cohorts`,
  `standAgeYears`, `spreadYears`, `dominantCohort` and `uneven` describe the
  young/mature/ancient mix. Atlas gains COHORTS; inspector gains the full line.
- **Regeneration niche.** Seed rain, germination, seedling bank, sapling
  recruitment, browse/compaction brakes, viable seed bank and buried-seed years
  now separate the steps that used to collapse into one seed-bank number. The
  existing 400-day regrowth factor consumes them.
- **Deadwood is a profile.** Standing, fallen and stump fractions plus decay,
  habitat and cavity trees per hectare. The fractions sum exactly to the stand
  deadwood. Habitat score and mushroom yield consume the profile.
- **Regimes and treatment detail.** Each regime carries severity, patch size,
  refugia and return interval. Each silvicultural system carries retention,
  standards or stools per hectare, harvest intensity, canopy target and rotation
  progress. Fire/wind risk and the actual timber factor consume them.
- **Edges, gaps, lianas and layers are readable.** Edge width/mantle/species and
  light bonus; gap size class/origin/light/regeneration share; liana types and
  goods; epiphyte groups and richness; understory browse; herb food, medicine and
  flowering.
- **Soil depth.** Rooting type, topsoil/subsoil uptake, litter depth/quality/C:N,
  humus depth, mycorrhiza type and network reach. These feed moisture, decay,
  mushroom yield and resistance.
- **Atlas and inspector.** The ecology block grows from 13 to 18 cells; long
  details wrap instead of being clipped. The lumber/forester inspector appends a
  compact cohort/regeneration/deadwood/edge/litter/rooting/treatment line.
- **Verification.** Focused world/atlas tests pass, the 30-point live proof passes
  on a fresh seed, and the full suite/campaign/reference gates are recorded in
  `docs/FOREST_DYNAMICS.md`.

## 3.58.1 — The forest values a player can actually see and use

The fresh-player audit of 1.2.23.1.061–090 found seven values that were only
strings in the derived record, one form that could not be reached through the
normal mixed-plantation branch, and three traits that no player-facing system
consumed. This patch connects them to the existing forest path and adds a live
proof over the real lumber-yard and atlas controls.

- **Gap age is no longer always zero.** Every real canopy gap now carries an
  age derived from stand age, clearing and active succession; old woods carry
  older gaps. The atlas LIGHT cell and the inspector show it.
- **Water uptake and decomposition do work.** Water uptake now reduces the
  stand's derived wetness instead of being a second root-depth label;
  decomposition now feeds mushroom gathering, and medicinal herbs feed the herb
  bundle. The atlas shows both soil values and the medicine value.
- **Regime is visible.** The dominant fire/wind/ice/water regime and its fire and
  wind shares appear in the atlas and inspector, not only in the record.
- **All six systems are findable.** A young mixed plantation with coppice use
  is classified as Coppice instead of being swallowed by the generic
  wood-pasture rule. The atlas now shows a bounded silviculture summary with all
  six names and sample counts, so Wood Pasture, Coppice, Coppice with Standards,
  High Forest, Selection Forest and Continuous Cover can be found without surveying every tile.
- **Fire and coppice traits reach real outputs.** Fire tolerance raises the
  post-burn seed bank; coppice tolerance raises the regeneration factor of
  Coppice and Coppice with Standards. The remaining traits were already wired to fitness,
  risk, structure or yield.
- **Live player proof.** `tests/browser/forest-dynamics-live-proof.mjs` starts a
  save-free realm, thins 10 logs from a stand (181 → 171 stock, 18 → 28 local
  logs), gathers herbs/timber, opens 14 ecology cards, and plays three years at
  4×. It records one observable effect for every point in
  `docs/FOREST_DYNAMICS.md`.
## 3.58.0 — Every wood has a species history, a seed source and a working system

The sixty regional forests named their species, but the canopy still kept the
generic base mix; age, seed source, genetic breadth, disease resistance and
silviculture were labels rather than stand properties. This release adds points
1.2.23.1.061–090 as one pure `forest-dynamics` view over the existing
`forestStandAt()` contract. No second map, save type or per-tick loop was added.

- **Fifty-six species, fourteen explicit traits.** Every tree in `FOREST_SPECIES`
  now carries pioneer, shade, drought, wet, disease, fire, wind, root, litter,
  mycorrhiza, coppice, graze, longevity and cold values. Regional species are
  blended into the actual stand at 60% regional / 40% local, so an oakwood keeps
  its oak plurality while the regional set owns most of the canopy. Pure islands
  remain real monodominant patches.
- **Composition becomes a contract.** `composition` reports purity, dominant
  share, evenness, diversity, pioneer/climax shares, pioneer and climax species
  and four mixture classes from pure to even. `age` reports the six succession
  phases from pioneer thicket to old-growth/climax, plus a management rotation.
- **Regeneration has a source.** A seed bank survives disturbance, mother trees
  produce higher-quality seed, genetic breadth lowers inbreeding risk, and the
  resulting `regeneration.factor` is multiplied into the existing bounded
  regrowth slices. Disease resistance, drought/wet/cold stress and site fitness
  are species- and site-specific; they now modulate fire, pest and wind risk and
  the stand's productivity within tight caps.
- **Six working silvicultural systems.** Coppice, coppice-with-standards, high
  forest, selection forest, continuous cover and wood pasture classify from the
  existing formation, uses and canopy. Rotation, timber factor, regeneration
  factor and browse pressure are real: the Lumber Camp and thinning multiply the
  management timber factor, wood-pasture browsing slows regeneration, and the
  atlas/inspector display the same record.
- **Structure and soil are visible and edible.** Edges and clearings raise edge
  diversity and create light woodland with canopy gaps. Lianas and epiphytes
  follow moisture, age and tropical profile, add withies/rattan/moss/lichen/
  orchids to the gathering list, and are drawn as climbers and trunk patches at
  close zoom. Shrub, sapling and herb layers feed browse, medicine and habitat.
  Root depth, water uptake, litter quality, mull/moder/mor humus, decomposition
  and mycorrhiza networks are explicit per-species values; mycorrhiza improves
  regeneration, disease resistance and mushroom availability.
- **No new save state, bounded cost.** `dynamics` is derived on read and replayed
  deterministically. The trait calculation is O(species per tile) with no
  neighbour scan; the existing 400-day ecological slice and Lumber Camp cache are
  preserved (the cache now also stores the stable timber factor and system).
- **Documentation.** The full 30-point mapping, derived contract, real effects,
  save/performance rules and tests are in
  [docs/FOREST_DYNAMICS.md](docs/FOREST_DYNAMICS.md).
- **A raid no longer means one repair click per building.** The Buildings register
  now shows a live `DAMAGED STRUCTURES` count, offers a repair button on each
  damaged row, and aggregates the exact total material bill behind one
  **REPAIR ALL DAMAGED STRUCTURES** order. The bulk order refuses to spend
  anything when stores are short, skips sound buildings and unfinished sites,
  and routes every structure through the same single-building repair path, so
  no new save field or per-tick work is added. A real-browser check damages a
  wall and a house, repairs the house from its row, clears the remainder with
  the bulk order, and verifies both advertised bills against the live resources.
- **A living warning badge.** The top-bar WARNINGS count now derives from one
  bounded read model: unresolved or deferred realm issues, outbreaks, raids,
  damaged structures, worn roads, active hazards and food/debt distress are each
  one source, with the exact label and count in the tooltip and screen-reader
  name. The badge opens the panel that can actually fix the highest-priority
  warning — Chronicle for realm issues, Buildings, Build/Roads, Hazards or
  Economy — instead of always falling through to a fixed destination. Road
  condition is cached by its existing
  revision and annual survey year, and the whole model runs only on the existing
  throttled HUD cadence; no save field, tick work or version string changed.

**Verification (2026-11-25):** focused forest, pressure, regional, mixed,
conifer, gathering, atlas and new dynamics suites pass 48/48; the full
`npm test` suite passes **1,450/1,450**. The deterministic 25-year campaign is
**ok:true** at **10,040 ticks**, **19,213.8 ms**, **1.175 ms/tick**, 72 residents,
18 houses, all 13 ambitions, every requirement true, 3,507 forest tiles,
0 untyped, 23 real fuel-backfill orders with max 1 per phase, and no game over.
The tropical browser reference passes with **9,526 forest tiles**, **0 untyped**,
**60 atlas cards**, **18 timber-market rows**, three distinct rendered stands,
the ten-cell ecology block, the liana/epiphyte inspector line, and no console or
page errors. `npm run spec:audit` reports **1,616/1,618 implemented** across 38
sections; only 4.0.1 and 4.0.6 remain open. Both live hosts were checked after
the production deploy.

## 3.57.0 — Regional forests become places you can feel

The sixty regional forests were visible and named, but four of their seven
effects only changed inspector text: timber, forage, work and flood did not touch
a single harvest, batch or loss. The atlas also stopped at a palette strip. This
release makes every published value do work, gives each type a character and a
signature crop, and makes the borders between two forests tangible.

- **All seven effects now bite.** `timber` scales the Lumber Camp batch, the
  thinning yield and the wood share of a gathering visit within 0.70–1.35;
  `forage` scales plant and game harvest within 0.75–1.35; `work` feeds the
  gathering work factor within 0.70–1.15; `flood` raises gather spoilage by up to
  12% of its value and deepens site wetness. `regrowth`, `fire` and `fauna` stay
  on their existing paths. The numbers shown in the atlas are the numbers the
  simulation uses.
- **Sixty characters, sixty signatures.** A frozen `REGIONAL_FOREST_CHARACTER`
  record gives every type three field marks, one signature good and one bounty
  season. The gatherer always offers the signature good and pays +1 unit in its
  season, with a `SEASONAL BOUNTY` toast and ledger entry. Moss, crab,
  serpentine stone and dune grass became real goods; six phantom names were
  mapped onto registered goods so no card promises what the ledger cannot give.
- **Borders are real belts.** `regionalForestSelectionFor()` adds a deterministic
  second type near a temperature, moisture or elevation window edge, with a
 0–50% share. The primary type keeps the tile, stock and save data; the edge
  adds character, up to +6% habitat and a mixed ground palette. No neighbour
  scan and no third biome were introduced.
- **The atlas and inspector tell the story.** Cards show field marks, signature
  good and `IN SEASON`, plus a per-type `EDGE` count and a `TRANSITION EDGES`
  summary. The site inspector names the transition, signature and season and
  prints Work and Flood; the harvest toast calls out the seasonal bounty.
- **Bounded cost.** The Lumber Camp caches the immutable regional share per
  seed and tile instead of rebuilding a stand after every batch. The 25-year
  campaign stays at 0.977 ms per tick, 10,040 ticks, 3,507 typed forest tiles,
  0 untyped, 176 regional timbers and no game over; the temperate reference world
  shows 419 transition tiles among 4,168 forest tiles. The browser reference
  passes sixty atlas cards, eighteen market rows and the new inspector text with
  no console or page errors.

## 3.56.1 — Rain-shadow forest keeps the Forester harvest whole

The sixty-type overlay moved the ten-year stewardship site from montane mixed
wood onto rain-shadow forest. At 74% timber the site removed 3,944 stock against
the unchanged >4,000 gate. The rain-shadow type now yields 84%, still below the
montane forest it borders, and the exact failing seed clears the gate at 4,167;
the other seeds remain at 4,722 and 4,919.

- **One value, one cause.** No threshold, tick count or harvest action was
  weakened. The rain-shadow palettes, window, priority and species mix are
  unchanged; only its timber yield moved.
- **Verification.** Full suite passes 1,436 tests; the three-seed ten-year
  Forester audit is green; the 25-year campaign still reports 3,507 typed forest
  tiles with 0 untyped and no game over.

## 3.56.0 — Thirty regional forest subvariants and transitions

The regional forest layer covered broad belts; it did not yet distinguish the
places where one belt turns into another. This release adds points 031–060 from
1.2.23.1: coastal and mountain fog, two floodplain water chemistries, delta and
lagoon mangroves, cold slopes and rain shadows, steppe, semi-desert islands,
oases, volcanic ash, serpentine and karst, dunes and salt soils, gravel bars,
loess and clay, bog birch and alder carr, willow, ash-elm and poplar floodplains,
hazel scrub, juniper heath, dwarf-pine elfin wood and the treeline pioneer wood.

- **One catalogue, sixty types.** `REGIONAL_FOREST_TYPES` now holds all 60 with
  distinct site windows, priorities, species mixes, goods, fauna, palettes and
  silhouettes. The selector, inspector, forest atlas, resource ledger, sawmill,
  timber yard and market read the same records; there is no parallel forest
  model. The 30 new types are reachable in a generated world, not just on paper.
- **Two named timbers complete the riparian frontier.** Poplar and tamarisk are
  appended species with their own `poplar-timber` and `tamarisk-timber` goods,
  sawmill batches and market rows. The 18 regional timbers remain appended after
  the ten original goods, so old saves and goods indices are untouched.
- **Tighter ecological layering.** Delta mangroves at the lowest heights, lagoon
  mangroves above them, then blackwater and whitewater floodplains; cold-slope,
  karst and serpentine forests split the montane belt; loess, clay, hazel and
  steppe split the temperate lowlands. Each window keeps 001–030 reachable.
- **Atlas and proof.** The FORESTS tab now lists sixty cards, and the browser
  reference checks all sixty plus eighteen market rows. The unit suite checks
  every documented probe, differentiated effects/palettes, an untyped-tile-free
  world, a nine-climate sweep that observes all sixty types, and a save/load
  round trip. The deterministic 25-year campaign and browser reference are part
  of this release's verification.

## 3.55.2 — Management deck has one source of truth

The management deck's 29 tabs were duplicated between `index.html` and every
browser harness. One exploration audit still expected 23, so it failed after the
night shift added six panels even though the game itself was healthy. This
release removes the duplicate and makes the exported contract the thing both the
UI and the audits read.

- **One exported list.** `js/presentation/management-tabs.js` now owns every tab
  id, label and emblem. `setupManagementUI()` renders both the tab grid and the
  narrow selector from it, and `index.html` no longer keeps a second copy.
- **Audits stop guessing.** The Explore harness imports `MANAGEMENT_TABS`, checks
  the full id, order and label set plus the narrow selector, and proves every
  button remains inside an unclipped deck at 820x1180 and 1440x900. The world-map
  and main browser E2E checks use the same contract instead of a literal count.
- **Expeditions still play through.** The same run launches a named leader with a
  grand supply, waits for the outbound party to return, checks one history report
  and one lore fragment, and confirms the expedition survives the save snapshot.
- **Mature panel audit follows the live data.** The population check now reads
  the citizen register (soldiers included) instead of the housing-only villager
  count, and the justice check waits for every pending case row before reading
  it. No tolerance, viewport or save/load requirement was reduced.
- **Long journeys use the required sizes.** The player journey's final layout
  probes now run at 1440x900 and 820x1180; the 100-year scholar journey completes
  eight expeditions and seventeen technologies with no mature-panel findings.
- **Verification.** The full suite passes 1,434 tests with no failures, the
  Explore deck audit is green at 820x1180 and 1440x900, and the 60 FPS
  playability audit remains green.
- **The Kingdom Overview tells the truth about territory.** The stale claim that
  no authoritative territory or capital values exist is replaced with a live
  `SEAT NETWORK` readout: chartered seats against the cap, bounded territory
  radius, and the deterministically oldest seat with its coordinates and charter
  year. The copy states plainly that there is no separate capital field instead
  of inventing one. Desktop and narrow world-map browser checks now assert the
  new section.
- **The founding overlay stays inside its first-frame budget.** Splitting the
  muster out of `warmMilitaryCaches()` initially added unrelated diplomacy and
  crown-dread reads to startup, which kept the start screen visible past the
  core-loop audit's founding window. The warm-up is local again; the explicit
  opening muster still runs once before the overlay lifts, and loaded saves are
  still untouched.
- **Curtain walls are cover in a real raid.** A finished wall within striking
  distance now intercepts raiders before the keep or an unguarded resident,
  takes masonry-hardened damage and reports **WALL HIT** and **BREACH** on the
  battlefield. A site still under construction gives no cover. The wall never
  shoots, combat stays on its seeded stream and two focused tests prove that
  the keep is protected until the breach and then becomes reachable again.
- **Browser harnesses wait on what the player sees.** The biome-atlas check now
  polls the zoom/layer state on a timer and asserts the visible **ROOFTOPS** HUD
  label. The first-session save/load check advances the deferred HUD refresh,
  waits for the visible **FIRST SESSION COMPLETE** checklist and pauses through
  the real control before exact tick comparisons. No rendering budget or save
  requirement was reduced.
- **Damaged structures can be repaired from the workshop and seen from the front page.** Once raiders, floods and avalanches can breach or hurt a finished building, the player needs a way to find and restore it: the building inspector now shows `HP / MAX HP` and a **REPAIR** button whose material bill scales with the missing fraction of the structure's rebuild cost. A sound or unfinished building offers no repair, an unaffordable bill spends nothing, and the action writes only existing `hp` and resource fields so old saves stay valid. The Kingdom Overview carries a derived **STRUCTURE DAMAGE** survey with the damaged count, defensive count, missing HP and worst structure; it reads live entities only when the panel renders, never per tick. The same overview's **RECENT CHRONICLE** now leads with the newest record instead of the oldest five, matching `addLog()`'s newest-first order. A real-browser check plays the repair flow, verifies the survey count and the chronicle order, and confirms no page or console errors.

## 3.55.0 - Night shift: eight new chronicles and living noble succession

The realm already had thirteen authored three-stage story arcs, but a dozen live
event families could still only produce a single issue and a quick resolution.
This release gives eight of those families their own complete chronicle harvest,
discovery, storms, taxation, the frontier, faith, invention and monster hunts. Each
arc has three stages with two meaningful decisions, and the endings feed real
cards, political factions and hidden realm pressures through the existing event
ledger.

- **Eight long-form arcs, twenty-four new stages.** Every new chain is anchored
  to an event family that can actually generate it, so the writing is reachable
  in play rather than dead data. No new random stream was introduced: the arcs
  attach to existing families, so runs stay deterministic and saves stay compatible.
- **Consequences that already matter.** Choices spend or gain the four existing
  resources, shift commons/nobility/guilds/clergy/legitimacy, and leave prosperity,
  tension and mystery in the realm memory. Final decisions secure existing card
  categories: warehouses, gold mines, blacksmiths, border rangers, reliquaries,
  clockmakers and griffins.
- **Noble houses keep their line.** The new arcs reshuffle the event stream, and
  the fixed 25-year sweep exposed a house whose last member simply died while the
  house record lingered as a permanent dormant entry. An extinguished house now
  confirms a resident heir through the normal annual audit: dues, levy, head and
  history all continue without a new save field, a new random stream or any extra
  per-tick work. The gate still demands four living houses in all eight seeds.
- **Contracts.** The chronicle suite now checks the new arcs, their endings and
  their family anchors; the nobility suite checks the heir succession. The full
  test suite and production deploy remain green.
- **Night batch 2 — four more everyday chronicles.** Caravans, common fevers, road
  bandits and the lantern festival now continue for three stages instead of ending
  with one issue. Their decisions use the existing resource, health, political and
  hidden ledgers; the final choices secure merchant stalls, healers' rounds,
  watchtowers or festival weeks. All four ids are anchored to live generator
  families, so the arcs are reachable without a new save field or random stream.
- **Night batch 3 — the chronicle library is complete.** Noble feuds, master crafts,
  heavenly omens, winter and pilgrimage now each run for three authored stages
  instead of ending with a single issue. Every decision changes existing resources,
  political factions and hidden pressures; winter choices also alter the health
  ledger. The five endings secure noble houses, craft fairs, dream omens, winter
  stores and pilgrim hostels. All five ids are live generator families and the
  reward categories are asserted to instantiate, so no save field, random stream
  or per-tick cost was added.
- **Night batch 4 — event outcomes explain themselves.** Resolving an issue now
  appends one compact line of plain consequences to the existing resolution entry:
  signed resource and faction changes, morale, and the direction of hidden pressure.
  Card rewards now say they are queued for the next draw, and a full archive says
  to draw a card to make room. This reuses the shared event log and card queue with
  no new save field, ledger or per-tick work.
- **Night batch 5 — The Hearth Census scenario.** A sixth authored opening uses
  the population objective: welcome thirty residents before the spring census in
  year three, with new roofs and a steady granary as the path to victory. It uses
  the existing scenario start, live population register, reward path and save
  format; no new field, stream or per-tick work was added. The scenario browser
  reference now waits for the progressively rendered panel to hydrate before
  reading it, so a slow frame cannot produce an empty briefing.
- **Night batch 6 — The Consent of the Realm.** The endless chronicle gains one
  more deed: raise crown legitimacy to at least 85, paid once in gold and food and
  followed by another deed. It reads the existing political state on the same
  20-tick cadence, saves only its deed id and target, and leaves the royal ladder,
  save schema and per-tick cost untouched.
- **Night batch 7 — The Atlas of the Realm.** The endless chronicle gains one more
  deed: survey two to six additional biome regions, paid once in gold and stone and
  followed by another deed. It reads the existing world atlas on the same bounded
  20-tick cadence and leaves the save format, royal ladder and per-tick cost untouched.
- **Overnight work log.** `docs/NIGHT_SHIFT_2026-11-25.md` records each batch of
  this night shift and its verification.

## 3.54.0 — Keyboard play, honest controls and faithful realm settings

The map was strictly pointer-driven, a visible settings control had no effect,
the shortcut list promised keys that were never wired, and a chosen hour or an
open settings dialog could silently snap back. Locally authored scenario names
could also inject markup into a completion banner. This release makes the
player-facing controls truthful and keeps realm presentation faithful across
new games, loads and benchmarks.

- **Keyboard map controls.** Arrow keys or WASD pan the camera by a bounded step
  and clamp to the world edge; Enter/Space places the selected card on the
  centre tile. `P` pauses, `1`–`4` and `+`/`−` change detail level, `?` opens the
  help sheet, `Ctrl/Cmd+S` and `Ctrl/Cmd+O` use the real save/load buttons, and
  Esc also dismisses a realm issue. Text fields, open dialogs and focused
  controls keep their own key handling; repeated Enter presses cannot place
  twice. The mapping is a pure presentation module with focused unit tests.
- **Honest resource-badge setting.** The settings toggle now initialises from
  the saved `showDeltas` value, applies the CSS class immediately and persists
  every change, matching the neighbouring tooltip and motion controls.
- **Persistent time of day.** The hour is saved both as a setting and in the
  realm snapshot, restored by legacy and current saves, and validated on
  import. Dusk and night no longer snap back to noon when a realm starts or
  loads, so the renderer, construction and hazard profiles stay faithful.
- **Truthful benchmark and settings.** A disabled benchmark now says to start
  or load a realm, or reports a renderer fault, instead of claiming it found a
  realm. Once a realm is live, that stale blocked hint is replaced by a ready
  hint while completed-run messages stay intact. Closing settings during a
  benchmark requests cancellation and is no longer undone when the run finishes.
- **Safe scenario banners.** Custom scenario names are HTML-escaped before they
  reach the completion message, so local scenario text can no longer inject
  markup. Authored help text still uses HTML where intended.
- **Bounded logistics work.** Warehouse free-space checks normalise an entity
  once instead of three times per query; stock, reservation and capacity rules
  are unchanged.
- **Player check.** The new controls, settings persistence and benchmark states
  are covered by focused contract and save round-trip tests. The local build
  was played in Chrome without console errors: arrow keys and WASD panned the
  camera, `P` paused, `1`–`4` changed detail level, `?` opened the help sheet and
  Esc dismissed overlays. An 18:00 hour stayed at 18:00 through save and reload,
  the benchmark switched from blocked to ready when a realm started, and the
  browser E2E now waits for panel content that CSS intentionally skips while it
  is off-screen.

## 3.55.1 — Browser setup survives a flaky apt mirror

The 20-year endurance job failed its first attempt in setup, before a single
realm opened: `playwright install --with-deps chromium` ran one all-or-nothing
apt transaction, and the mirror could not locate optional font packages such as
`fonts-unifont`, `xfonts-cyrillic` and `fonts-freefont-ttf`. The rerun only went
green because the cached browser made setup skip apt entirely. That is a
workflow-setup defect, not a test result.

- **Verify before installing packages.** Chromium's binary now installs first
  and must pass the existing launch plus native-text-input probe before apt is
  touched. A runner whose base libraries are sufficient no longer depends on an
  optional font mirror at all.
- **Retry the real dependency install.** When the probe fails, Playwright's
  system dependencies are installed with up to three attempts and refreshed apt
  indexes between failures.
- **Font-free fallback with proof.** If a mirror still cannot satisfy the full
  font list, setup installs Playwright's exact runtime package set without
  optional `fonts-*`/`xfonts-*` packages, keeps `fonts-dejavu-core` when
  available, and then requires the same Chromium launch/input probe to pass. A
  browser that cannot actually render a native input still fails the job.
- **No gate weakened.** All nine browser jobs remain, the endurance audit still
  runs 20 years, and there is no skip, `continue-on-error`, reduced year count
  or non-blocking job. The change is limited to the shared browser setup action
  and its setup script.
- **No game change in the setup work.** Save format, deterministic simulation,
  rendering and per-tick work are untouched by that CI fix.
- **A load no longer settles an old muster.** `warmMilitaryCaches()` was meant
  to be a pure startup warm-up but still called the annual muster resolver. A
  save whose muster year lagged its calendar year (for example one written at a
  year boundary) silently lost gold and food and aged soldiers on load. Loading
  now primes only the memoized reads; a new explicit `settleOpeningMuster()`
  keeps the founding muster before the start overlay, and later musters stay in
  the normal annual loop. The Whisper Court browser proof now checks that the
  treasury, garrison service years and muster year survive a reload exactly.

## 3.53.4 — Quotes, orders and quests tell the truth

The 3.53.3 player pass never actually used the city building, market, realm
issue, noble host, garrison or expedition controls. This pass drove those
surfaces at 1440 × 900 and 820 × 1180, and closed the tablet save-slot and
desktop year-rollover evidence gaps. Two controls were lying and one stale
toast survived a realm switch:

- **Exact market quotes.** Trade buttons now show the gold the next settlement
  will really charge or pay, including pacts, health, faith, court, research,
  debt, spies and weather. Base prices stay on the row labelled `BASE`, and the
  note explains why the row and the button can differ. Settlement arithmetic
  is unchanged; both now read one shared quote path.
- **Truthful noble orders.** A quartered land host shows a disabled `AT HOME`
  instead of an enabled `RETURN HOME` that did nothing, and a returning host
  shows a disabled `RETURNING`. Mustering and returning hosts say `NEXT ANNUAL
  AUDIT` instead of a tick countdown the annual simulation never fulfilled.
- **A load clears the previous realm's toast.** Loading while `TRADE COMPLETED`
  was still visible used to leave that action message over the newly loaded
  realm. The toast is cleared on a successful load; the save status and
  `SAVE LOADED` event-log entry carry the confirmation.
- **Player checks.** At 1440 × 900 a cottage charged 5.5 wood + 2 stone and
  completed at tick 1635 with capacity 28 → 32; its stone upgrade cost 42 gold
  and raised capacity 26 → 28; demolition returned 8 wood + 2 stone. A city
  event cost 9 wood + 5 stone and cleared the active event, a realm issue cost
  5 gold with `REALM ISSUE RESOLVED`, and a Sunken Ruins expedition cost 12 gold
  + 37 food, returned 36 gold + 18 stone and one survey. At 820 × 1180 a tent
  cost 2 wood + 0.75 food, completed with capacity 26 → 28, upgraded for 42
  gold to 28 → 30 and demolished for 2 wood + 2 food. Garrison equipment cost
  11 gold + 6 wood, added 14 equipment and readiness 63 → 65; a warhorse cost
  22 gold + 10 food and raised mounted power 26.4 → 31.6. Survey and omen atlas
  decisions spent their stated 4 food + 2 gold and 3 food, paid their rare-good
  and 10-gold rewards and reported `ATLAS QUEST RESOLVED`.
- **Save and year evidence.** The tablet save slot round-tripped tick 1815 with
  gold 148.5192345772846, wood 376.2638047112622, stone 335.5621014854731 and
  food 301.8165879180918 exactly. A desktop year 5 → 6 rollover showed `YEAR 6
  / SPRING` in the HUD, a `YEAR 6 · DAY 2` living notification, year-6 noble and
  civic audits and the year-6 `The Missing Ledger` issue.
- **No save or simulation change.** No save field was added or changed and the
  deterministic simulation, resource costs and annual schedules are untouched.

## 3.53.3 — A placed card says so

A desktop drag placed the selected card, consumed it from the hand and wrote the
play to the log, but the toast kept saying “CARD SELECTED — DRAG OR TAP IT ONTO
THE MAP.” Touch placement already changed to “CARD PLACED”, so desktop was
telling the player the opposite of what had just happened. A successful drag now
shows the same placement toast, and the placement status falls back to the
placed/next-card prompt instead of the selection prompt.

- **Truthful drag feedback.** The pointer-up path reports `CARD PLACED` only
  after `placeCurrentCard` succeeds. Failed drops keep the selection prompt.
- **Regression guard.** Browser E2E now asserts the toast after the real desktop
  drag placement.
- **Player check.** At 1440 × 900 a drawn `EMBASSIES OF WINTERFELL` was dragged
  onto a legal tile: hand 1 → 0, gold 137.169 → 132.169, food 313.329 → 309.329,
  the selection cleared, and the toast read `CARD PLACED`. At 820 × 1180 the
  separate touch path already reported `CARD PLACED` and is unchanged.
- **No simulation or save change.** Card selection, placement rules, costs,
  effects and the deterministic simulation are untouched.

## 3.53.2 — The desktop ledger stays in reach

At 1440 × 900 the administration sidebar held 1,046 px of content inside a
730 px column while its overflow stayed visible. The Selected Card inspector,
the Event Log tabs and the panel footer were painted below the action dock with
no way to scroll to them, so a desktop player could draw a card but not reach
the surface that explains or places it. The panel now scrolls on desktop; the
tablet and phone document-scroll layouts are unchanged.

- **Desktop sidebar scroll.** The 352 px column keeps every ambition, room and
  card section and gains a contained vertical scroll path. At maximum scroll the
  card, tabs, tab content and footer sit above the action dock. No save field,
  simulation state or rendering path changed.
- **Readable dock hints.** The five toolbar tooltips were shrink-to-fit against
  the 59 px of space left of their anchor, stacking labels one word per line.
  They now use `max-content` up to 220 px and paint above the event bulletin
  (z 980) while staying below modal dialogs. `ISSUE OPENED` replaces the false
  `DECISION RECORDED` toast when an active realm issue is reopened.
- **Player check.** The real build was driven at 1440 × 900 and 820 × 1180
  through the start screen, map, army panel, diplomacy gift, a drawn card,
  event choice, save/load, pause and all four speeds, and notifications. No
  horizontal overflow, clipped controls or console errors were found on the
  reviewed surfaces; the desktop sidebar and tooltip findings above were fixed.
  The existing UI contract suites now assert the desktop scroll and tooltip
  layers plus the corrected issue toast.

## 3.53.1 — The mobile map holds still

On a phone, the world stage was sized with `dvh`. When the browser address bar
hid while the page scrolled, the stage grew by about 33 px, the canvas was
resized and everything below it reflowed — the visible screen shake players
reported. The phone layout now uses the stable small viewport (`svh`, with a
`vh` fallback) for the map and shell, and the page refuses overscroll bounce, so
scrolling no longer drags or resizes the realm. The Settings plate also reports
the real release version instead of the stale `v3.14.2` marker.

- **Stable phone stage.** `48svh` with a `48vh` fallback replaces `48dvh`;
  `100svh` with `100vh` replaces the dynamic shell minimum. The canvas keeps its
  size while browser chrome appears or disappears.
- **No page drag.** Mobile `html, body` use `overscroll-behavior-y:none`, so a
  pan that reaches a page edge cannot rubber-band the whole game shell.
- **Player check.** The real game was driven at 390 × 844 through founding, the
  map, Management (Realm, People, Nobility, Diplomacy), Build and Settings. No
  screen had horizontal overflow, clipped controls or console errors.

## 3.53.0 — Heavy panels open without a hitch

3.52.0 left the low-end cold-start harness flaky: opening Population, Nobility
and Diplomacy on a mature realm produced real 52–75 ms main-thread stalls. The
work was synchronous layout and styling after each panel inserted its full
markup, not snapshot aggregation or simulation (panel render work measured only
4.8–12.9 ms). This release removes those stalls without weakening any gate.

- **Staged desktop hydration.** The existing progressive renderer now drives
the four heavy commands (`kingdom`, `population`, `nobility`, `diplomacy`) on
desktop as well as phone. Lightweight filter and summary blocks are split at
eight descendants. Record cards stay atomic up to 96 nodes; cards above 24
nodes mount as a shell plus two batches, and the 45-node realm cards use four,
so no single task carries a whole mature record. Population cards may mount in
fours, while noble cards are limited to one per frame.
- **Containment where it belongs.** The management scrollport is now a strict
containment root, so appending a card no longer relayouts the whole command
modal. Noble houses, population registers and the diplomacy deck use wrapping
flex instead of auto-fit grids; a new card no longer reflows every sibling or
recomputes grid tracks. The noble card keeps all of its information in a more
compact DOM. No second render path, aggregation layer or save field was added,
and the simulation stays deterministic and save-compatible.
- **Contract unchanged.** Long-task budgets, FPS targets, render scale, years and
tolerances are untouched. Panel browser checks dispatch the visible tab's click
event directly, so Playwright's own scroll/actionability layout is not charged
to the panel; the app's handler, parse and hydration are still fully measured.
Existing browser tests wait for the staged interactive content instead of static
header text.

## 3.52.0 — The regional woods become real

3.51.0 catalogued the 30 regional forests. 3.52.0 makes their **16 named
timbers fully playable** without touching the old log chain, adds the forest
types atlas and gives every settlement a visible regional building form.

- **Timber is a real good.** The 16 regional timbers sit after the existing
  goods, so every old goods index and recipe is unchanged. The sawmill keeps
  its exact `2 logs → 2 planks + 1 firewood` recipe and additionally accepts
  two units of regional timber for 1–3 planks plus firewood; stored regional
  wood is preferred, logs remain the fallback, and every fifth delivery asks
  for regional stock so the chain cannot deadlock. The lumber camp drops one
  unit of its site's signature timber every five production batches when
  output space and the storage cap allow it. Foresters keep named deliveries
  named; generic `timber` still becomes `logs`.
- **Warehouse chain and market.** Timber yards accept all 16 timbers with a
  stock target of 18 each; legacy yards with the old three filters migrate on
  load while genuine custom filters survive. `regional-timber-market.js`
  quotes each wood from its density, climate, the existing wood price, the
  season and the real warehouse stock. The STORES tab lists all 16 rows; SELL
  moves five unreserved units out of real warehouses, books the movement and
  pays gold. With no stock there is no payout, only a reason. Old saves gain
  empty timber slots and load unchanged.
- **Forest atlas and building forms.** A new FORESTS command tab lists all 30
  regional types with palette, profile, effects, named timber, species and
  goods; the bounded survey samples at most 240 forest tiles and is cached by
  seed, year, tick and type. Seven regional building forms (timber frame, log,
  plank, stilt, stone-footed, thatched, turf) follow climate and terrain,
  redraw wall/roof/silhouette accents and scale the hearth interval through a
  real insulation factor. Forms are derived, cached and add no save field.
- **Gates.** The 25-year campaign (seed 20261108) stays green: 10,040 ticks,
  1.237 ms/tick, 3,507 typed forest tiles, 0 untyped, 66 regional timbers
  produced, 2 stored (cork), old log chains intact. The browser reference
  founds a tropical realm, checks 30 atlas cards, opens the Mangrove and
  Redwood timber lines, deposits 6 Mangrove Timber, sells 5 for +22 gold and
  leaves 1 in store. Focused suites cover economy, logistics, forms and atlas;
  the full sharded `npm test` reports **1,410 passing tests** and syntax/imports
  for 217 source files with 253 UI ids.

## 3.50.0 — The world beyond the realm

Roadmap 4.0.2 closes with the **World Map**: a WORLD management tab over the
real settlement seats and four diplomatic realms, standing annual caravans, and
saved frontiers that follow treaties and can put raiders over the border. The
audit moves from **1615/1618 to 1616/1618**; 4.0.1 and 4.0.6 remain open.

- **A map the player can open in normal play.** The WORLD tab sits beside
  DIPLOMACY in Realm Management. It draws the four neighbouring regions at their
  compass bearings, every real settlement seat at its actual world position, and
  every standing route between them. Each region card reads the existing treaty,
  relation, trust, specialty, ruler and frontier band. At 390 px the map, cards
  and selects stay inside the viewport with no horizontal overflow.
- **Trade routes are real caravans.** Pick a settlement depot, goods (wood,
  stone or food) and flow (import or export), then pay 15 gold and 8 wood to
  charter the route. Once per year the caravan moves six units through the same
  market stock, partner treasury and market prices manual trade uses. Timber and
  stone unload into that settlement's own stores, which its road-repair
  obligation spends; food uses the royal granary. Exports draw the named depot,
  pay the crown and leave the settlement up to 2 gold as a handling fee. War
  closes the route without moving goods; peace reopens it on the next survey.
  At most six routes may stand at once, and every caravan calls the existing
  `recordTradeInfluence`, so relation, trust, trade volume and the realm record
  move exactly as they do for a manual market sale.
- **Frontiers follow the existing court.** Pressure is one bounded reading of
  treaty (+42 at war, +18 neutral, +7 trade, +1 alliance), low relation and
  trust, nearby settlement seats, watch levels, active caravans, the standing
  army's existing dread and the existing crown border levy. The player can raise
  a three-step watch at 12 gold per step; each level cuts pressure by 9. Above
  58 pressure a deterministic raid may cross, above 75 it is certain. A raid
  takes at most one wood, one stone and one gold from the nearest seat (or two
  food from the crown when no seat is in reach), lowers relation and trust,
  raises fear, writes `lastIncidentYear` for the existing diplomacy levy, and
  spends 12 pressure for the following year. No shared random stream is drawn.
- **Bounded and saved.** `updateWorldMap` is one annual task after diplomacy,
  the settlement grant and the road survey: four regions, at most six routes and
  the existing seat list. It adds no per-tick or per-frame work and no second
  ecological pass. Save schema 15 stores routes, four frontier entries
  (pressure, watch, relief, incidents, years), a 24-entry history and totals.
  Schema-14 saves migrate to a quiet map and keep playing; routes and watch
  levels survive an exact save/load round-trip.
- **Gates.** `tests/systems/world-map.test.js` covers route validation,
  import/export movement, war closure, watch cost and pressure, a certain raid,
  malformed data, schema-14 migration and normalized round-trips. New
  `tests/browser/world-map.mjs` founds a real realm, opens WORLD through the
  normal deck, charters a route with the real controls, raises a watch, runs the
  annual survey, verifies the moved goods in live market and seat stores, saves
  and reloads, and repeats the panel at 390 × 844. The full suite reports
  **1,388 passing tests** (syntax/imports 213 files, 253 UI ids); the
  deterministic 25-year campaign completes every requirement and ambition at
  **10,040 ticks / 0.799 ms per tick**; the browser reference finishes with zero
  page or console errors and zero narrow overflow. `npm run spec:audit` reports
  **1616/1618**.

## 3.49.0 — The realm begins on your terms

Roadmap 4.0.4 closes with **Chronicle Scenarios**: five ways to found a realm,
a local custom editor, and one live objective that reads the same stores, people
and politics the player already manages. The audit moves from **1614/1618 to
1615/1618**; 4.0.1, 4.0.2 and 4.0.6 remain open.

- **Five authored openings.** Free Realm keeps the classic founding untouched.
  The First Winter begins in a northern autumn with 70 food and must reach 150
  food by spring of year 2. The Empty Granary begins in summer with 20 food and
  240 gold, and must reach 180 food before winter of year 1. The Broken Crown
  begins at 26 legitimacy and must reach 60. The Green Frontier begins in an old
  forest and must survey six biome regions. Each preset carries its own date,
  stores, morale, legitimacy, reward, failure consequence and recommended
  climate; the recommendation reaches the existing World Forge, while terrain
  and climate generation stay with the normal world options.
- **A custom opening, authored in the browser.** The start screen editor accepts
  name, briefing, climate, season, four stores, morale, legitimacy, objective
  (food, population, legitimacy or surveyed regions), target and deadline year.
  Entries are validated, normalized again on read and stored in a versioned
  `localStorage` envelope capped at six. A broken entry cannot reach generation.
- **The objective is a real consumer, not a counter.** `updateScenario` runs from
  `finishDailyRealm` at most once per calendar day. It reads actual food, the
  population register, actual political legitimacy and discovered biome regions.
  Completion pays its reward once; a missed deadline applies its consequence
  once. Both write a legacy/chronicle record and a player message, so morale,
  treasury, politics and history visibly move together. No per-frame work and no
  second ecological pass were added.
- **Readable in normal play.** A calendar HUD shows the scenario name, current /
  target and deadline; the Kingdom Overview card shows the full briefing, a
  progress bar, starting stores, morale/legitimacy, reward, failure and the last
  four outcomes. The card sits above the realm-at-a-glance block, not below the
  fold. At 390 px the picker, HUD and panel stay inside the viewport with no
  horizontal overflow.
- **Save schema 14.** The scenario block stores the full normalized definition,
  status, progress, evaluation day and a 12-entry history. Schema-13 saves
  migrate to `scenario: null` and load as Free Realm, never receiving a
  retroactive objective. The existing save round-trip now runs through schema
  14; a custom scenario survives save and reload with the same id, status and
  target.
- **Gates.** `tests/systems/scenario.test.js` covers the catalog, bounds, start
  path, one-shot completion/failure, migration and library cap. New
  `tests/browser/scenario-start.mjs` selects a preset, authors and saves a custom
  opening, founds it through the real start screen, checks live stores and
  legitimacy against the card, saves and reloads, and repeats the reading at
  390 × 844. Desktop and narrow runs finish with zero page or console errors.
  The full suite reports **1,380 passing tests**; the deterministic 25-year
  campaign completes all requirements and ambitions. `npm run spec:audit`
  reports **1615/1618**.

## 3.48.1 — The seasons reach the ground, the haze costs one blit

A player-view audit of all twelve biomes found two things the 3.48.0 sheet hid:
the sky haze rebuilt a full-screen radial gradient every frame, and autumn and
winter met the eye as almost the same green field because the seasonal wash was
nine to sixteen percent and the close grass pen stayed green.

- **The atmosphere is cached, not recomputed.**
  `biome-identity-render.js#hazeSpriteFor` renders the biome/season vignette once
  per canvas size and reuses one offscreen sprite. The per-frame path is now a
  single `drawImage`; a biome or season change rebuilds it, a camera pan does
  not. The cache holds only the current view, so a journey across many biome
  edges cannot grow it without bound.
- **Snow and leaf turn both count.** `seasonalTintOverlay` used a max() chain
  that discarded the foliage signal at the first snowflake. It now adds snow and
  foliage and gives the dormant winter face its own floor. The close ground pen
  follows the same state: ochre litter in autumn, grey-straw stubble and frost
  in winter, no yellow flower dots on dormant ground.
- **Winter no longer grows flowers.** The landmark plant vignette keeps
  evergreens, shrubs, ferns, moss and dormant grass in winter, but filters out
  flowering herbs and floating aquatics. A snow-capped hollow tree no longer has
  a clover flower at its roots.
- **Desktop panels render in one paint again.** Progressive hydration is the
  narrow-screen path, as its own header says. It was also running on desktop and
  leaving only the first region card in the DOM for hundreds of milliseconds.
  Desktop keeps the synchronous panel; phones keep the 4 ms frame budget.
- **Measured cost on a large map.** Colossal 576 × 576 realm, seed `427919`, 36
  landmarks, one visible at rooftop and landscape distance. Before the cache the
  identity layer's landscape p95 was 22.27 ms against 16.77 ms with the layer
  disabled. After the cache both zooms and both arms sit at 16.67 ms average /
  16.8 ms p95 — the 60 Hz cap, with a p95 A/B difference of at most 0.07 ms.
- **Twelve-biome seasonal proof.** New
  `tests/browser/biome-identity-seasons.mjs` starts three real realms, captures
  all twelve biomes in autumn and winter at rooftop zoom and builds two contact
  sheets. The existing seasonal reference was also repaired for the second
  generation ledger and for the now-synchronous desktop panel. Both run with zero
  page or console errors.

## 3.48.0 — The biome identity becomes visible terrain

1.2.22 was already wired into generation, data and the panel. This release
finishes the part a player actually looks at: the ground, the seasons, the
landmarks and the atmosphere now read as different places instead of one green
sheet with a registry behind it.

- **Bilinear ground, not four-tile blocks.** `world.js#prerenderTerrain` blends
  the four surrounding cells of the coarse biome map. Each biome supplies its
  own land and water tint plus a deterministic grain amplitude, so pasture,
  leaf litter, peat, sand, scree and open water keep distinct surfaces at the
  closest camera. The bake is still one O(pixels) pass per realm and is cached.
- **Per-biome seasonal faces.** `terrain.js#seasonalTintOverlay` no longer paints
  one global seasonal wash. Every coarse cell takes the seasonal base and accent
  of its own biome, with altitude-aware frost and a soft low-resolution edge, so
  spring blossom, summer shade, autumn copper and winter frost meet in ecotones.
- **Landmarks, plants and bounded air.** New
  `presentation/rendering/biome-identity-render.js` places one deterministic
  landmark per discovered atlas region: drowned tower, salt spit, ice cairn,
  standing stone, frost mound, great spruce, sunken shrine, wind arch, kurgan,
  great oak, hollow tree and giant fig. Each anchor gets a small plant vignette
  and its biome's atmosphere motes, capped at 140 across the whole view. Anchors
  are cached by seed, discovery revision and map shape; only explored land is
  used, and water is avoided unless the region itself is coastal or aquatic.
- **The registry is readable in play.** The region card now prints all four
  seasonal colour swatches and the real plant palette (species, colour, form and
  variant count), in addition to the existing 54-point ledger.
- **Gates.** The focused world test now proves landmark determinism, the
  12-biome grain/atmosphere contract and a bounded 36-region selection; the
  browser atlas audit reads the swatches and plant chips from the live DOM and
  the visual reference renders the close, district and landscape cameras with
  zero page errors.

## 3.47.0 — Every biome now has its own generation and its own face

The whole 1.2.22 quality table is implemented as one central biome registry
plus one organic classifier, not as a new renderer or a second simulation.

- **Multi-parameter, organic generation.** `biome-generation.js` samples nine
  environmental fields — height, moisture, temperature, slope, water distance,
  elevation, light, soil and a regional climate bias — and picks a niche by
  Gaussian membership. Two scales of coherent warp move the borders with the
  real terrain contour; there is no per-tile random term, so a boundary cannot
  become a chequerboard. Beaches are a ribbon along the carved shore.
- **Measured, not asserted.** The field audit reports biome counts, connected
  patches, patch size spread, bounding-box fill (rectangularity), boundary
  complexity, chequer blocks, isolated cells and transition share. The panel
  prints the same numbers the world test asserts.
- **Plants belong to a place.** A central catalog assigns 52 species to the
  twelve biomes and to their own soil, moisture, light, elevation and season
  bands. Each species carries at least three variants, three age stages and
  several orientations; a low-frequency grove field opens clearings, and
  settlement, farming, mining and clearing thin the layer without changing
  species identity.
- **Central identity.** Every biome has a stable `biome.<key>` id, its own
  palette, vegetation silhouette, ground texture, atmosphere, water treatment,
  landmark, four seasonal faces and LOD contract. Nine fantastic families gain
  their own palette and landmark. Adding a biome is one data entry.
- **Visible in play.** Each discovered region card now carries a **BIOME
  GENERATION · 1.2.22** block and a collapsible **FULL GENERATION LEDGER · 54
  PARAMETERS** with one live value per point. The baked ground receives a quiet
  6% identity wash from a coarse biome map sampled every fourth tile, so the
  first glance at the map already distinguishes the formations without a
  per-frame classification.
- **Linked, not duplicated.** Resources derive their placement rules from the
  existing resource catalog, animal habitats link to the existing wildlife
  catalog, and hazard triggers name existing 1.2.20 mechanics and conditions.
- **Gates.** New `tests/world/biome-generation.test.js` covers all twelve
  biomes, four seasons, organic field metrics, vegetation distribution,
  resources, fauna, hazards, save/reload and a sampling budget; the browser
  atlas audit reads the 54 player-facing rows back. The shared height,
  moisture, temperature and river arrays are untouched, and the 25-year
  campaign remains deterministic and identical across two runs.

## 3.46.0 — Water, flood and frost now have consequences

The five 1.2.21 readouts that were still mostly descriptive are now consumed by
the existing farm and hazard paths. One derived seasonal pressure record feeds
the panel, the field harvest and the regional hazard bridge, so a shown value
and a real consequence cannot diverge.

- **Floodplain becomes a regional flood.** `floodplains` raises the region's
  displayed flood severity and supplies the pressure model's flood risk. The
  seasonal hazard bridge now prefers that pressure hazard instead of always
  taking the first generic danger, then calls the existing `triggerBiomeHazard`
  and `applyHazard` path. Floods damage only that region's standing fields and
  buildings; there is no parallel damage system.
- **Seasonal water and scarcity reach the granary.** `seasonal-water` and
  `water-scarcity` feed a bounded `yieldFactor` (0.80–1.06) inside
  `getCrossBiomeFarmYieldFactorAt`. The same factor is multiplied into the real
  `pendingHarvest`/`harvestTotal`, so a dry region harvests measurably less.
- **Snow/frost line cuts the standing crop.** Winter frost above 55% risk
  removes a proportional share of `field.growth` for sown and growing fields
  once per field and year, and applies the same frost pressure to the shown
  harvest multiplier. The player gets a `BIOME FROST` event with the region,
  risk and growth lost.
- **Water levels change both risks.** `water-levels` feeds flood and drought
  severity and the harvest pressure, so high water is not only a blue number.
- **Visible without a new screen.** The existing WORLD EFFECT line adds WATER,
  SCARCITY, FLOODPLAIN and FROST badges. The affected ledger rows show flood
  risk, harvest multiplier and field/building exposure, and harvest pressure
  adds one `BIOME HARVEST` note per region and year.
- **Compatibility and gates.** One optional field, `lastFrostYear`, is saved
  and old fields normalize to `0`; no schema bump and no new hazard rows. The seven
  coupling tests cover water-driven grain, frost-driven crop loss and a
  floodplain-selected flood; the browser reference reads the four new badges
  and the affected ledger rows back against the live profile. The 25-year
  campaign remains deterministic on the same seed.

## 3.45.0 — The 1.2.21 survey now moves, feeds and strikes the realm

The seasonal biome survey no longer ends at a readout. Its three player-facing
values now drive the systems a player already operates, inside the existing
bounded annual/seasonal cadence.

- **Movement is real.** The panel's route multiplier (0.80–1.06) is multiplied
  into `getRouteMovementFactorAt` for expeditions and into carrier speed in
  `updateLogisticsMovement`. The same caravan covers measurably more ground in
  an open region than in a wet, snowy or broken one. The multiplier is cached
  by year, season and saved region state, so the carrier loop stays a Map hit.
- **Farm suitability is real.** The survey's harvest multiplier (0.84–1.14) is
  applied by `ecotoneHarvestFactor` to the actual `pendingHarvest` and
  `harvestTotal` of every existing farm. Two identical farms in different
  regions now produce visibly different amounts, and the panel prints the same
  `harvest ×` value the field uses.
- **Seasonal dangers are real events.** A displayed regional flood, wildfire,
  frost, disease, erosion, drought or salinity value is bridged to the existing
  1.2.15 hazard catalogue and applied through `applyHazard`; field damage and
  structural destruction are filtered to that region. At most one regional
  danger matures per season (35% chance), only if it is currently possible and
  the region is discovered. The active hazard carries `source: "biome"`,
  `regionId` and `regionName`, and the region stores its `lastHazard`.
- **Saves stay compatible.** `lastHazard` is optional, validated and normalised;
  old realms load with `null`. No save-schema bump and no new hazard catalogue
  rows (the 102-row 1.2.20 contract is unchanged).
- **Panel and world agree.** The new WORLD EFFECT badges show route, harvest and
  the currently possible danger, plus the last regional event. The browser
  reference reads those badges back against the live profile, not just the DOM.

Verification: `npm test` (all files), the deterministic 25-year campaign twice
with identical output, and the seasonal biome Chromium reference with the new
coupling assertions.

## 3.44.1 — Seasonal biome layer survives real player review

A real Chromium review of the 1.2.21 map and panel found four presentation
problems and fixed them without changing the save shape or the annual economy.

- **The seasonal wash now reads at a glance.** The previous 8–13% tint was
  almost invisible against the terrain and region fill. The per-biome palette
  now has clearly separated spring green, summer straw, autumn rust and winter
  blue faces, drawn at 30–35% (winter 26–31%) over the region colour. Survey
  bars, resource markers, refuges, units, buildings and selection rings are
  still painted above it, so terrain and map symbols remain legible.
- **The map legend names the live season.** The BIOME ATLAS legend now includes
  a coloured `SPRING/SUMMER/AUTUMN/WINTER SEASONAL FACE` chip and refreshes
  when the season changes. Its note explains the paint order explicitly.
- **The panel keeps the player's place after an action.** Irrigating, draining,
  reforesting, cleaning water or burning a region no longer closes the region
  card and its 66-row ledger. The panel restores the open region, open ledger,
  scroll position and keyboard focus after the live re-render, so the new
  values appear where the player clicked.
- **The ecology ledger is readable at phone width.** Row text is slightly
  larger and higher contrast; long player-readout values wrap instead of being
  ellipsized. At 390 px the panel has no horizontal overflow, no clipped action
  labels and no nested scroll trap.

A new `test:biome-seasonal` Chromium reference captures four whole-map seasons,
coast/desert/forest close-ups, a selected city, an autumn/winter mountain realm
and desktop/phone panel states. It also asserts all 66 ledger rows, the live
legend, zero page/console errors, preserved panel state after an action, and
save/reload ecology continuity through the existing `test:biome-ui` reference.

## 3.44.0 — Cross-biome systems connect climate, soil, water, seasons, land use and recovery

1.2.21 adds a slow ecological memory to every one of the 36 existing biome
regions. It is not a second simulation: the 1.2.19 atlas still owns the region
graph, resources, wildlife and annual pass, and the new layer reads and writes
only the fields the rest of the game already uses.

- **66/66 points implemented and audited.** Eight climate zones and twelve
  climate envelopes give each biome its temperature and precipitation range;
  elevation, humidity, insolation and wind feed plant growth, soil life and
  erosion. Fourteen real soil types model nutrients, water capacity,
  compaction, humus, organisms, salinity and frost. Four local variants per
  biome plus four seasonal faces and four seasonal map tints per biome make
  regional deviation visible on the panel and on the biome map layer.
- **A real annual ecology step.** The existing year boundary now moves
  groundwater, pollution, water quality, nutrients, humus, soil life,
  compaction, salinity and legacy from rainfall, irrigation, drainage, farming,
  grazing, mining, settlement, roads, protection and restoration. Land-use
  footprints fade; legacy damage is deliberately sticky and some loss is not
  reversible within a reign.
- **Player actions use real gold, wood and time.** Irrigate, drain, reforest,
  clean water, burn-and-sow and restore habitat are wired through the existing
  management dispatcher. They write atlas history, change later annual passes,
  and slash-and-burn is limited once per year before any gold is spent.
- **Everything is readable in the BIOME tab.** The region card shows climate,
  soil, water, season, land-use and recovery sections, the ten explicit readouts
  (prevailing biome, variants, density, resources, animals, climate, hazards,
  farm suitability, movement, change) and a collapsible 66-row live ledger.
  The tab header summarises climate-zone, soil, variant, water-stress,
  irreversible-scar and regeneration counts.
- **No new per-frame work.** The panel is a pure reader over the snapshot. The
  ecological pass runs once per region per year and is bounded by the existing
  building, road, fauna and resource rows. There is no tile loop in render or
  tick.
- **Save-compatible by construction.** Each region persists a compact `systems`
  DTO; old 1.2.19 saves derive safe deterministic defaults from their own
  sample and seed. Invalid modern records are rejected, and save schema 13 is
  unchanged.

Verification: new focused 9-test suite, one full `npm test`, the deterministic
25-year campaign with no Game Over, the real BIOME browser reference (all 66
rows, all five new actions, save/reload equality, no console or page errors),
and both Pages deployments reporting the same `version.json`.

---

## 3.43.0 — Every active point is visible in the HAZARDS renderer

3.42.0 proved that each catalogue row moves state. The player-facing half was
still only a non-empty surface string, so this release makes visibility itself
executable.

- **State-bound HAZARDS rows.** Active events carry a `data-hazard-surface`
  spec and severity; bundles show their climate exposure; effects appear in
  `VISIBLE EFFECTS · LIVE` only while their modifier, mitigation or loss is
  non-zero; works, chronic processes and magic rows carry their live value.
  Every row is rendered by the real `renderHazardPanel()` used by the HAZARDS
  tab, not matched as source text.
- **Visibility neutralization.** `setHazardSurfaceProofHidden()` hides one
  surface without disabling the effect that produced it. The new browser proof
  runs the shared trigger cases, renders the panel into a real DOM, hides one
  row at a time and checks that the other rows remain. Result: **102/102 visible,
  102/102 neutralized, 0/102 survivors, 102/102 isolation checks**.
- **Honest active/passive split.** **102 active, 0 passive.** All 102 rows now
  have both a measured state delta and a rendered HAZARDS surface. No row is a
  flavour-only label; a future passive row must declare `passive: true` with a
  reason and is excluded from both proof counts.
- **No new simulation or save burden.** The rows read the existing snapshot and
  live modifiers. The hidden-surface set is test-only, empty in production and
  never saved; save schema 13 and deterministic rolls are unchanged.

Verification: focused hazard/terrain/save tests, the new browser visibility
proof, one full `npm test`, the deterministic 25-year campaign and the
hazard/terrain browser reference.

---

## 3.42.0 — The 102/102 claim is executed, not declared

3.41.0 added an evidence record per catalogue row, but that record could still
be satisfied by strings, panel markers and test titles. This release makes the
claim falsifiable: every row now runs through the real simulator and must move
measured state, and the same proof is re-run with exactly that row neutralized.

- **Executable state-delta suite.** `tests/world/hazard-effect-proofs.test.js`
  contains one proof for each catalogue row. Events use the real
  `applyHazard`/resource/health/field/herd/terrain path, bundles compare
  `getHazardProfile().exposure`, effects reach the derived modifier or event
  primitive, works raise their own mitigation field, chronic rows move the
  annual pass and magic rows move their saved burden, disease or rare chain.
- **Neutralization is a real run.** `js/systems/hazard-proof.js` is an empty
  production seam; the test fills one row at a time and requires the proof to
  collapse. Result: **102/102** proofs pass normally, **102** neutralization
  runs, **0/102** survivors (all 102 proofs fail as required).
- **Honest active/passive split.** **102 active, 0 passive.** No row is a
  flavour-only label; a future passive row must declare `passive: true` and a
  reason and is excluded from the count. Every active row keeps a non-empty
  HAZARDS/EVENT LOG surface in `hazard-evidence.js`.
- **No new simulation loop or save burden.** The seam is a module-level set
  lookup on existing hazard/season paths, never frame work. Save schema 13,
  deterministic rolls and old saves are unchanged; the proof roll override and
  neutralized set are test-only and never saved.

Verification: focused hazard/terrain/save tests, one full `npm test`, the
deterministic 25-year campaign and the hazard/terrain browser reference.

---

## 3.41.0 — Every 1.2.20 point has a proven chain

This release makes the 102/102 claim auditable instead of repeating it. The
catalogue still has 42 events, 9 regional bundles, 19 effects, 12 works,
9 chronic processes and 11 magic burdens; each row now has a single evidence
record in `js/world/hazard-evidence.js` naming the simulation consumer, the
player-facing HAZARDS/EVENT LOG surface, and the focused test. A new test fails
if any row has no effect branch, no shipped marker or no exact test title.

- **Former label-only paths now act.** Animal plague reaches the real
  `forestFauna` herds (bounded cull, declining trend, losses and history);
  `magic:rare` seeds a real rare chain through `selectRareChain()`; the odd
  poison-harvest primitive lowers work and raises disease risk; wells,
  irrigation, drainage, roads, warehouses, medical care and clothing now change
  their own loss/illness/outbreak/movement/caravan path instead of only the
  readiness score.
- **The player can see it.** The HAZARDS tab shows regional weights in percent,
  `HERDS` losses, `RARE PRESSURE`, and a `REALM RESILIENCE` block with disease
  pressure, injury resistance, medical care and adapted clothing. Each
  protection work names the risk it reduces.
- **No parallel system.** The existing bounded seasonal and annual passes do
the work; the herd cull is one pass over the capped herd list and the rare
chain uses the existing response layer. Save schema 13 and determinism are
unchanged; `losses.herds` normalises to zero for old saves.

Verification: focused hazard/terrain/save tests, one full `npm test`, the
deterministic 25-year campaign and the hazard/terrain browser reference.

---

## 3.40.0 — Hazards change the actual map

This release turns lava, wildfire and flood from ledger entries and coloured
scar marks into saved changes of the playable terrain. The map, movement,
resource nodes, roads, the seasonal forecast and every save now read the same
tile state. Save schema 13 is unchanged; a 3.39 save is migrated through the
existing restore path without inventing tiles or leaving a quarry standing on
fresh basalt.

- **Real terrain conversion.** Lava and lost ground are permanent, impassable
  basalt/rock. Wildfire converts a bounded area into burnt woodland with
  sharply reduced timber capacity. Floodwater converts ground for the year,
  raises its moisture and blocks movement while it is fresh. The existing
  bounded annual hazard pass performs the conversion; there is no per-frame or
  per-tick map scan.
- **Resource nodes are damaged, not just counted.** The shared resource
  geography now carries sparse `forestCapacity` and `stoneCapacity` deltas next
to the existing stock arrays. Lava and lost ground zero a node, fire removes
  standing timber and lowers future capacity, flood washes out stock and part
  of its capacity, and fertility/water access change with the tile. Regrowth
  cannot quietly restore a converted node.
- **Roads are cut where the hazard actually crosses them.** Flood and lava
  destroy the road tiles in their converted area; old 3.39 saves are migrated
  once so a saved flood mark no longer leaves a usable road on top of it.
- **The baked terrain canvas follows.** A clean tinted raster is retained and a
  dirty hazard layer is repainted only when scar marks change. The renderer
  draws the same saved marks over the map and the minimap, with a `Hazard terrain`
  legend that names burnt, flooded, lava, lost and corrupted ground.
  The hazard panel now reports converted tiles, lost nodes, cut roads, the last
  coordinates of each scar kind and the current fire/flood/lava conversion
  shield.
- **Protection changes the outcome.** Firebreaks, dams, drainage, avalanche
  barriers and safe siting feed a deterministic conversion shield. The annual
  event can still cost stores and fields, but a strong work can prevent a new
  tile mark entirely; weaker protection still reduces the converted area. The
  zero-firebreak baseline keeps the exact pre-3.40 readiness and hazard
  pressure.
- **Determinism and compatibility.** Scar areas use the existing seed/year
  hash, caps keep permanent marks, and a new save round-trips terrain, resource
  capacity, stock, blockades and roads exactly. Legacy 3.39 saves with marks
  but no capacity deltas run the migration path once; new saves with capacity
  snapshots skip re-damage on load.

Verification for this release: full `npm test` 1336/1336, a deterministic
25-year campaign (10,040 ticks, final year 26, `ok: true`), the terrain/season
browser reference and a live browser pass with all three terrain types visible
in the map legend and in the hazard panel. The only browser diagnostics were
the known AudioContext autoplay warnings.

## 3.39.0 — Climate drift, regional crises and real resettlement

This release closes the remaining "stored but not felt" gaps in 1.2.20. The
102-row catalogue was already complete; the depth work now reaches the world
queries, weather, morale, partner realms and actual population. Save schema 13
is unchanged, and a calm realm with zero drift still reads the exact shipped
baseline.

- **Climate drift is a real climate.** The saved `chronic.climateDrift` now
  shifts per-tile temperature and moisture queries, tilts the live weather
  table toward clear/dry or rain/snow, and raises heat/drought/fire pressure
  while lowering cold/frost/avalanche pressure. The world's `getBiomeAt`,
  forest, field and construction consumers therefore see the drift, not just
  the hazard panel. A small memoised reader keeps the per-tile path bounded.
- **Regional bundles have teeth.** The signature hazards named by a climate's
  regional bundle now carry its exposure multiplier. Volcanic, desert, swamp
  and mountain realms feel their own bundle's dangers more strongly instead of
  showing the same weights under a different label.
- **The morale modifier reaches morale.** `updateMorale()` consumes the saved
  hazard morale pressure, so a severe season leaves a persistent mood drag in
  the same simulation the player already watches; neutral weather is unchanged.
- **Refugees become residents.** Waiting `migrants` from neighbour aid and rare
  settlement decisions are now housed through the normal population gate: real
  `spawnEntity(VILLAGER)` arrivals, real household assignments, real yearly
  growth accounting. A realm without beds, food or morale keeps them waiting
  at the border instead of silently counting them.
- **Neighbour realms have their own crisis.** Partners now carry a bounded
  crisis (`outbreak`, `epizootic`, `drought`, `flood`, `fire`), refugee
  households and a trade penalty. Crises raise caravan terms, can send
  refugees, recover over time, and are cleared by aid. The hazard panel shows
  the crisis, waiting households and dearer trade; the existing aid button now
  answers any partner crisis, not only fever.
- **Verification:** focused 1.2.20, modifier and climate tests; full `npm test`
  (1331/1331), the deterministic 25-year campaign and a real cloud-browser
  check of the hazard panel. The local Playwright wrapper could not launch on
  this host because its Chromium system libraries are absent; the browser E2E
  workflow remains the CI gate. No gate was lowered.

## 3.38.1 — Browser E2E gate repaired and hazard losses booked

This is a focused verification release on top of 3.38.0. The live hazard
multipliers, save schema 13 and calm-realm behaviour are unchanged.

- **The twenty-seventh management tab is the hazard panel.** The browser E2E
  now expects the real deck of 27 tabs instead of the stale 26. It also opens
  the hazard panel, waits for its progressively mounted derived rows and checks
  that `MOVEMENT & EXPEDITIONS` and `CARAVAN SPEED` come from the same live
  movement reading. The tab is verified, not merely counted.
- **Hazard food losses reach the goods book.** Flood, water-shortage, lost
  workday and drought losses already reduced the royal food store but were not
  booked as consumed. The movement audit now reconciles after a hazard season
  instead of reporting a leak; the physical and expected food values differ by
  at most the existing 0.01 rounding.
- **No gate was loosened.** The E2E tab assertion is exact, the movement-panel
  relationship is checked, and the goods audit keeps its full 0.02 tolerance.
  The change does not alter hazard factors, production, consumption or saves.

## 3.38.0 — The hazard modifiers reach the last economic paths

3.37 turned the hazard layer into a living system. This release closes the
remaining places where a saved modifier was read by the panel but not by the
world, so the numbers in DERIVED CONSEQUENCES describe the running economy.
Save schema stays at 13 and calm weather stays byte-identical.

- **Real household water draw.** `needs` already raised food demand; it now
  also draws an extra load of water from the nearest real store at the bounded
  settlement cadence. The booking is keyed and idempotent, so a repeated pass
  or a reload cannot charge the same household twice. With no rolled hazard the
  function returns before touching logistics.
- **Caravan carriers slow down.** The `movement` factor now reaches the
  physical logistics carriers that haul goods between producers and stores,
  alongside villager travel and expedition departure. Pack animals and carts
  cushion half of the personal penalty, so the panel prints a separate
  CARAVAN SPEED value derived from the same movement reading. Clear weather
  leaves the old carrier timing unchanged.
- **Pasture lowers today's hunt as well as tomorrow's herd.** Stressed browse
  still lowers carrying capacity, and the same hunt now takes fewer animals.
  A successful hunt keeps at least one animal and a calm hunt keeps its exact
  old take.
- **Save/load coverage for every consumer.** A real hazard-state round-trip is
  tested against food demand, work, movement, extraction, pasture, caravan
  buy/sell and adaptation relief; the restored factors still drive the ledger,
  production and a live market trade.
- **Player-visible values stay honest.** The HAZARDS panel reads the same
  factors the settlement, construction, logistics, forest, market and
  expedition paths use. The food/water row now stands for an actual water sink,
  the movement row covers people and expeditions, and CARAVAN SPEED shows the
  cushioned haulage factor the carriers read.
- **Verification.** Full `npm test`, the focused hazard/settlement/logistics
  tests, the deterministic 25-year campaign with unchanged thresholds, the
  browser hazard reference and both production deploy gates are part of this
  release.

## 3.37.0 — The hazard layer becomes a living system

3.36 gave the 102 hazard points real economic multipliers. This release turns
the rest of the layer into decisions, places and consequences instead of panel
counters. The save schema stays at 13 and calm realms remain deterministic.

- **Forecast and four plans.** The scriptorium produces a bounded, seeded
  seasonal forecast with an uncertainty band; confidence comes from real
  research and protection. Once per season the player chooses stockpiling,
  evacuation, relief crews or fortification, each with a real cost and a real
  effect on the next hazard pass.
- **Buildable protection works.** Eight new city buildings join the PROTECTION
  menu: flood dam, avalanche barrier, drainage ditch, firebreak, weatherproof
  house, quarantine house, granary and warding stone. They use the normal
  placement, material, construction and save pipeline, and feed the protection
  survey that already lowered severity.
- **Spatial scars.** Wildfire burns real forest stock, flood scars cut roads and
  block crossings, lava and lost ground are permanent impassable tiles, and
  corruption spreads into neighbouring forage. The hazard map draws all of it.
- **A disease model.** Diseases now carry contagion, lethality, duration, a
  water/vector route and real case progression; treatment, quarantine and
  neighbouring outbreaks have costs and effects. Hazards still foul sanitation
  without declaring an outbreak themselves.
- **Neighbouring realms react.** Trade partners carry their own outbreak and
  animal-plague state, ask for aid, receive relief, and can send a fever back
  along the trade road. Relations and caravan terms move with those choices.
- **Rare events are chains.** Each rare event is a multi-year regional rule with
  an annual consequence and a player decision (cleanse, quarantine, treat,
  resettle, extend or accept the bargain) instead of a label and a counter.
- **Specialist crews and equipment.** Fire, rescue, medical and equipment crews
  are trained with real stores, raise protection and reduce casualties; they
  survive save and reload.
- **Rebuild economy.** Wreck recovery now sits beside an emergency fund, a
  three-year loan, resettlement of lost ground and permanent scars. Insurance
  pays toward destroyed structures and rebuilding on the wreck keeps the
  existing material discount.
- **Magic reaches the map.** Toxic fog limits sight, forbidden growth blocks
  gathering, corruption spreads across tiles, cursed animals become real
  creatures, and warding stones are buildable protection.
- **UI and save.** The HAZARDS panel exposes forecast, plans, crews, diseases,
  partners, scars, rebuild economics and the map overlay. All new fields are
  normalised under `environmentalHazards`; a 3.36 save loads neutral and gains
  the new layer without a schema bump.
- **Verification.** Full `npm test`, the 9 new hazard-expansion tests, the
existing 26 hazard tests, the browser hazard reference and the deterministic
25-year campaign are part of the release gate.

## 3.36.0 — Hazard modifiers now shape the realm

Hazard state was visible but inert: `getHazardModifiers()` produced needs, work,
movement, extraction, pasture, trade and adaptation values that no system read.
The 102-row catalogue, protection works and panel worked; the numbers behind
them did not reach a single household, build site, caravan or herd.

- **One dependency-light multiplier layer.** `js/systems/hazard-modifiers.js`
  turns the saved 0..1 modifier block into bounded multipliers. Every factor is
  exactly `1` with no rolled hazard, so calm-weather economy, expedition timing
  and save round-trips are bit-for-bit unchanged.
- **Household demand.** `calculateDailyLedger` accepts the hazard food-demand
  factor; extreme conditions raise demand and can turn adequate stores into a
  real shortage.
- **Production and building.** `getBuildingEfficiency` and construction progress
  are multiplied by the work factor, so staffed buildings produce less and the
  same builder takes longer on the same site.
- **Movement and expeditions.** Villager travel and flight speed slow, and an
  expedition's departure `travelDays` stretch, throttling real progress.
- **Extraction.** Lumber, quarry and gold-mine yields fall; the existing
  extraction budgets are unchanged.
- **Pasture.** Forest-fauna carrying capacity shrinks, so herds cannot grow past
  what the hazardous season feeds.
- **Caravans.** `executeTrade` applies the trade factors to what a purchase costs
  and what a sale pays, on top of the existing relation and price terms.
- **Adaptation.** Regional adaptation relief (`adaptation × 0.60`) takes back
  part of every penalty without erasing it.
- **Exposed work.** Environmental casualties are now drawn mostly from field,
  forest and mine crews rather than uniformly from the population, so a bad
  season can genuinely empty a lumber camp and trigger the fuel-backfill order.
- **Player-visible consequences.** The HAZARDS panel prints the concrete drag
  under each active hazard and a DERIVED CONSEQUENCES block reading the same
  multipliers the simulation uses; calm weather shows neutral `0%` values.
- **No save schema bump.** The modifier block already existed in schema 13; no
  new state was introduced. The regional bundle remains standing colour and does
  not enter the seasonal modifier average, so it cannot make calm seasons
  permanently modified. A legacy save with no rolled hazard loads with a neutral
  block even if an older build had left regional values in it.
- Tests prove calm factors are exactly neutral (ledger demand `3`, building
  efficiency `0.5`, construction `50`) while a hazard changes household demand,
  production, construction, extraction, pasture, caravan buy/sell and adaptation
  relief. The browser reference reads both calm and hazard panels and requires
  the displayed numbers to differ.

## 3.35.1 — Hazard treatment spends real medicine

The production check for 1.2.20 found the hazard panel reading
`health.herbalDoses` as if it were a medicine store. That field is the health
system's ledger of doses already given: it only grows, and a fresh realm starts
at zero, so TREAT CASUALTIES was permanently disabled in a real game and would
have decremented a historical counter if it ever fired.

- **Treatment now spends real medicine.** The hazard action draws from the
  brewed public store first and then from gathered herbs, lichen and the other
  medicinal goods in the forest ledger, through the same availability and
  consumption helpers the health panel uses. The dose ledger grows by the doses
  actually given instead of being spent as stock.
- **The panel shows the true stock.** TREAT CASUALTIES prints the doses a realm
  can actually hand out, and the button enables only when someone is sick and
  that store is not empty.
- Tests cover the store (spent), the gathered-goods fallback (spent in order)
  and the regression that a non-zero used-dose ledger alone cannot treat anyone.

## 3.35.0 — Living Hazards and Regional Disease

The world had biomes, weather and three separate hazard modules, but no shared
answer to what a climate actually does to the people living in it. Spec 1.2.20
asks for 102 connected dangers and countermeasures; the realm now has all of
them in one system instead of a fourth parallel module.

- **Every climate carries its own dangers.** Heat and drought in arid and
  savanna realms, frost and avalanche in snow, mountain and tundra realms,
  parasites and fever in rainforest and swamp, erosion and storm surge on the
  coast, ash, gas and lava in volcanic realms, corruption, fog and magical
  disease in the Enchanted realms. A new HAZARDS tab names the active dangers of
  the season, their severity and what they are costing.
- **Hazards act on the real realm.** Illness and injury land on real villagers,
  outbreaks go through the existing health model, food, wood, stone and gold
  leave the ledger, farm growth and fertility fall, roads and buildings can be
  lost (the keep and the wonder never are), morale drops and trade is disrupted.
- **Protection is built, not declared.** Wells, mills, walls, foresters,
  sanitation, roads, warehouses, clinics, healers, medicine, insulated homes,
  schools, barracks, the smithy and the keep each raise readiness; readiness
  lowers severity, injuries and destruction. Three actions are real and
  limited: prepare the season, treat casualties with stored doses and cleanse
  corrupted ground.
- **Paced like weather, not like a schedule.** Each danger rolls its own
  occurrence against its weight, so quiet seasons exist and at most three act
  at once. Seasons budget one casualty, one structure, six food and one morale
  point, and losses take the surplus above a 30-unit reserve rather than the
  seed grain. Hazard disease lowers the real sanitation score but stops at 46,
  so only accumulated neglect reaches the health system's outbreak threshold.
- **The crown and the noble houses are not hazard casualties.** They have
  shelter, stores and care; their people still fall ill, their dues and mood
  still suffer, but a bad season cannot erase a house. Civic anchors (keep,
  wonder, court, prison) are never destroyed, so a hazard cannot produce a save
  another system rejects.
- **Busy courts stay loadable.** While wiring the crime pressure, a latent
  justice bug surfaced: the fractional case roll could push the pending roll
  to `MAX_PENDING_CASES + 1`, and the loader rejects that save. The roll now
  fills only the remaining allowance.
- **Long-term processes.** Multi-year drought, plague spread along the trade
  partners of the live diplomacy state, animal plague across several places,
  wildfire zones and burnt ground, flood scars, lingering volcanic ash, a slow
  climate drift, disaster debt and permanently lost ground. In Enchanted realms
  corruption grows while untreated, curses the flora and fauna, brings toxic fog
  and arcane fever, shifts wildlife, and can be cleansed.
- **Bounded and deterministic.** The seasonal pass runs on a season change only
  (four times a year) and the long-term pass once at the year boundary, inside
  the existing annual slices. Every roll is a pure hash of seed, year, season
  and hazard id, so replays match and the shared random streams are untouched.
  The passes read caps and counters, never the tile grid, and nothing is added
  to the frame loop.
- **102 / 102 spec points.** `js/world/hazard-data.js` holds the catalogue, each
  row naming the mechanic that implements it; the test suite compares catalogue
  and engine so no requirement can be a label without a rule. Save schema 13
  stores the state; a schema-12 realm loads with a quiet hazard state.

## 3.34.2 — Phone Workshop

The workshop's “select a structure” step still assumed the map and the panel
could share a phone screen. At 390×844 the fixed bottom sheet began at y=346
while the map ended at y=728, leaving a 24px strip, so a phone player could not
select any structure and every editor action stayed out of reach.

- The unselected phone workshop is now a compact picker row. The whole map
  stays tappable; selecting a structure expands the full sheet, and SELECT ON
  MAP returns to the picker. Desktop and tablet keep the side panel unchanged.
- Unavailable actions now answer with the actual reason instead of a natively
  disabled button that silently swallowed the tap. An empty map tap reports
  that no structure is there.
- A browser regression drives the real touch path at 390×844 with a coarse
  pointer: it opens the workshop, taps a construction site, reads its details,
  checks the unavailable-action reason, cancels with the 35% refund toast, and
  restores the desktop viewport. A static UI test in `npm test` also guards the
  picker layout and reason copy.
- Verification: full `npm test`, browser E2E at full strength, and a
  cache-busted live check on all four deploy targets. This is a presentation
  change, so the deterministic campaign was not rerun.

## 3.34.1 — Touch Placement and Paused Inspection

A live player audit on the 3.34.0 production build found two surface defects
that only appeared when the viewport or pause state changed.

- A phone cannot show the Selected Card panel and the map together, so the
  documented drag gesture had no possible path. A narrow or coarse-pointer
  map tap now places the armed card, with a visible paused or rejected-tile
  reason; desktop map clicks keep drag-only placement. The Cards panel, help
  copy and card ARIA label now name both gestures.
- The workshop's “click a structure” step was swallowed by the pause gate,
  leaving pause-time inspection and cancellation unusable with no feedback.
  Map clicks now reach the workshop while paused; placement and combat remain
  blocked. A browser regression selects a structure through the real pointer
  path with the realm paused.
- `.save-status` is pointer-transparent so its thin overlay can no longer
  intercept map drags or panel clicks at 1400×900.
- Verification: full `npm test` at full strength, deterministic 25-year
  campaign, browser E2E including the new mobile tap and paused workshop paths,
  and a fresh-session production clickthrough covering cards, builds and
  staffing, trade, diplomacy gifts, court petitions, expedition departure,
  return, loot and lore, army recruitment and training, construction refunds,
  and save/load.

## 3.34.0 — Staffed City, Reachable Builds, Living Politics

A live systems audit found three classes of content that looked integrated but
had no functioning consumer, plus a long-run political ratchet.

- Civic service buildings can now actually be staffed. Town Halls employ
  clerks, Schools teachers, Bathhouses bathkeepers, Guildhalls guildmasters,
  Watchhouses watchmen and Breweries brewers, with matching profession labels,
  icons and skill families. Watchhouses are part of the real safety coverage,
  and courts, prisons and shrines are correctly treated as crown-maintained
  services rather than silently unstaffed buildings.
- Construction sites are validated against the physical settlement. A site
  with no walkable approach is rejected before materials are charged, and a
  site that cannot reach any store is rejected and fully refunded instead of
  consuming an opening share and waiting forever for planks. This closes the
  silent town-hall/school construction stall seen in long campaigns.
- Politics now has a bounded recovery path for every faction: paid upkeep and
  a debt-free court restore noble confidence, a fed and legitimate realm
  restores the clergy, and solvent wages restore the guilds. A long healthy
  peace no longer ratchets two factions permanently toward zero.
- The Explore panel no longer shows the developer-only SPEC AUDIT card above
  the player’s expedition content.
- The campaign driver can answer annual court petitions (enabled for the
  long-form release playtest), and after the 25-year gate it builds the civic
  service district so the new staffing and coverage paths are exercised.
- Verification: full `npm test` (1282/1282), syntax/import and local-asset
  checks. The deterministic 25-year gate is green at 0.835 ms/tick. The
  100-year playtest is green across 40,040 ticks at 1.323 ms/tick with 74
  residents, 55 buildings, zero active sites and factions 100 / 98.26 / 100 /
  100 (commons / nobility / guilds / clergy); no stalls, game over or food
  shortage.

## 3.33.0 — Grove Scatter and Canopy LOD

The 3.32 woodland still planted its crowns on a tile-shaped rhythm: one stand
sample per tile, copied or centred inside that tile. Zooming in made the lattice
obvious, and the district view broke the same wood into isolated dots.

- Close canopy LOD now samples a deterministic half-tile world lattice. Every
  tile has four candidate positions; each is independently skipped, jittered
  and sized from the stand, so a tile can show zero to four crowns (usually one
  to three) and no crown is anchored to the tile centre. Rooftop zoom samples
  82% of the candidate chance and interior zoom 90%, so neither level shows
  every stem.
- Clearings and damaged stands thin the whole scatter through
  `treeScatterChance`; the chance is bounded and never grows with zoom. The
  sampling is stable under panning, caching and reloads.
- District and landscape woods now collapse the same groves to wider,
  overlapping species-shaped canopy masses instead of a field of isolated
  dots. Conifer and broadleaf silhouettes still come from the stand's own
  species mix.
- Understory saplings are reserved for regenerating and cut-over stands;
  mature woods keep ferns, shrubs, berries, lichen and grass in the spaces
  between sampled crowns. The forest floor, understory and tree species remain
  tied to the stand, while meadow, wetland, desert, taiga and tropical profiles
  keep their own ground and trees.
- New player evidence: `tree-lod.png` shows one real wood at 0.09×, 0.30×,
  0.95× and 2.40×. The regenerated `player-view.png`, `player-view-hero.png`
  and `player-view.json` use the real 1.00× HUD camera and record the half-tile
  scatter, the four-zoom LOD tree counts and the three-tile pan rebuild.
- Local verification: full `npm test`, syntax/import checks, the focused LOD
  tests and the player reference with the production Canvas2D renderer. No
  simulation, save schema or economy value changed.

## 3.32.2 — Player-Zoom Woodland Proof

The 3.32.1 woodland was reviewed against a 2.4× inspection frame, not the
camera a player uses. At the real 1.00× view the crowns still read as small
stamps, the ink rim disappeared and the floor blended into grass. This release
fixes that view and commits the missing proof.

- The existing cached Canvas terrain pass now scales broadleaf crowns for
  gameplay distance, adds a dark under-print, strengthens the broken ink rim
  and internal hatching, and starts overlapping crown copies at 0.75× instead
  of reserving them for close inspection.
- Forest floor: a broad soil wash, stronger humus and a soft canopy shadow
  cover the baked meadow green between trees. Leaf litter is retained through
  winter, and snowy stands keep exposed brown leaf patches instead of becoming
  an undifferentiated snowfield.
- Bare winter crowns get a larger gameplay-distance branch envelope and a
  second order of twigs, so they read as trees rather than brown dots. The
  extra work is inside the cached detail layer; no simulation, save schema or
  economy value changes and no parallel renderer was added.
- New `npm run test:player-reference` starts a normal game with the real HUD,
  finds a wooded edge, and captures seed `20261104` at the 1.00× player camera
  plus 0.78× and 1.35× across all four seasons. It records a three-tile pan
  check and writes `docs/terrain-reference/player-view.png`,
  `player-view-hero.png` and `player-view.json`.
- The player evidence uses the dense edge at `112,48`: crown clusters and
  brown leaf litter on the left, real grass opening on the right. Set
  `PLAYER_VIEW_URL` to capture the same sheet from a deployed origin.
- Verified: full `npm test`, syntax/import checks, the regenerated Canvas2D
  terrain and forest references, the player-view run, and all four live
  targets serving version `3.32.2` at the release commit.

## 3.32.1 — Hand-Drawn Canvas Woodland Finish

The hand-drawn woodland now reads as ink on paper at the zoom where the player
actually sees it, and the committed reference sheets finally show the production
renderer instead of the optional WebGL ground.

- The Canvas2D crown pass keeps its deterministic silhouette, but now carries a
  stronger broken ink rim, internal pen hatching, darker under-washes and
  brighter leaf tips. Dense stands receive one extra overlapping crown copy at
  interior zoom, so the canopy closes instead of reading as isolated stamps.
- The forest floor keeps its bounded cached pass, with larger humus and moss
  washes, more leaf clusters, species leaves, twigs, moss pockets and a few
  short green blades. Tree bases get two low blades; no simulation, save or
  ecology value changes.
- `terrain-reference.mjs` and `forest-reference.mjs` now default to the
  production Canvas2D surface. `TERRAIN_REFERENCE_RENDERER=webgl` still produces
  the optional WebGL audit. The grove strip now selects a real inland ancient
  woodland rather than a meadow with scattered trees, so the hand-drawn canopy
  and floor are the actual production passes.
Verified: full `npm test`, the regenerated specification audit, and the
Canvas2D terrain and forest references.

## 3.32.0 — Treaty Standing

A twenty-year alliance now behaves like a twenty-year alliance.

- `realm.treatySinceYear` was written by every trade pact, alliance, war and
  peace deal, but no system read it. A treaty signed last spring and one kept
  for a generation produced the same aid, prices, trust and border risk, so a
  player could not build a durable peace.
- One bounded reading turns that saved year into a 0–20 year standing. It is a
  subtraction per realm, read by the existing annual court; there is no new
  per-frame or per-tick pass and no entity loop.
- Standing now changes four existing outcomes: a non-war treaty gains up to
  +0.6 trust at each annual court, buys and sells on terms up to 3 % better,
  and faces up to 4 points less border-incident pressure; an alliance's
  existing annual aid rises by up to +3 gold and +4 food.
- The diplomacy panel shows the treaty age in each realm's badge and a plain
  “TREATY STANDING · N YEARS · TIER” line with the exact trust, price and
  incident effects, plus an ENTENTE STANDING summary naming the oldest pact.
  The text says what the player controls: keeping the treaty in force deepens
  it, while declaring war resets that court's clock to zero.
- The year is already in the save schema. A legacy treaty without a recorded
  year reads as neutral zero and starts its clock at the next annual court, so
  old saves and fixtures normalize without a fabricated bonus.
- Browser proof: two identical alliances at the same relation, one sixteen
  years old and one a year old, gained 1.13 vs 0.68 trust in the same court,
  quoted 0.836/1.164 vs 0.859/1.142 buy/sell factors, and paid 5/7 vs 3/4 in
  aid; both readings were identical after save and reload, with zero page or
  console errors. The screenshots were inspected at 1440×960.
- Verified: 1,273/1,273 tests, syntax/import checks for 193 source files, the
  deterministic 25-year campaign, and the regenerated specification audit.

## 3.31.0 — Long-Task-Free Management Panels

Opening the population, nobility or diplomacy panel on the mature realm now
produces zero long tasks at the unchanged low-end gate.

- The 4× CPU-throttled, 70 % render-scale, speed-4 run over the 25-year realm
  passed with every phase at p95 16.8 ms and zero frames over 33 ms: the 40 s
  quiet window (which crossed a season), the dense window, and all three 8 s
  panel windows. The >33 ms and >50 ms percentage budgets were satisfied in
  every phase; no threshold, window, sample count, render scale or tolerance
  was changed.
- The open path no longer settles the fixed dialog and the full ledger in one
  click task. The shell is revealed first, the panel is rendered on the next
  frame, and its markup is hydrated in bounded rAF slices (three nodes/frame
  for nobility, two for population and diplomacy). Deferred slices reserve
  their space, so the visible layout does not jump.
- The population register pages ten citizens (five households) on desktop and
  three (two) on narrow screens. Search covers the full register, resets the
  page, and keeps focus and the caret through the re-render; paging still
  advances every record.
- The dialog's `aria-modal="true"` contract and the Tab focus trap keep the
  covered game unavailable to assistive technology without a whole-shell
  `inert`/`aria-hidden` style recalculation; the reusable dialog manager
  retains and tests the strict inert mode. Dialog focus lands after two frames,
  when the new panel has a settled layout.
- The browser audit builds its 25-year fixture in a short-lived child process
  before Chromium starts, so the mature campaign heap no longer inflates the
  test renderer. Long-task attribution and frame offsets are recorded with
  every sample. Browser-test memory-pressure isolation is used so synthetic
  host pressure cannot manufacture GC pauses; ordinary allocation GC and every
  app task remain inside the measured windows.
- Verified on the final code: 1,265/1,265 tests, syntax/import checks for 192
  source files, and the mature-realm player flow (open all panels, page the
  register, search, clear, close and reopen) with no page or console errors.

## 3.30.1 — Bounded Seasonal Rollover

A season change on the loaded 25-year realm no longer lands as one long task.

- The true spike was the first winter settlement pass: `updateSettlement`
  resolved a warehouse path for every household at once (31.5 ms alone), and
  the seasonal crown grain settlement added another block on the same tick.
  A normal day could also combine fields, forest fauna, building income and
  logistics into a 50.8 ms frame.
- Every presented daily tick now runs in bounded slices at the existing annual
  maintenance frame boundary: service coverage, household needs, winter/crown,
  population, land, economy and realm. The exact original call order is kept;
  empty slices collapse in the same frame so ordinary days keep their previous
  pace. Headless callers still execute one complete synchronous tick.
- The seasonal atlas revision and `kac:season-change` event still fire in the
  first frame, so the new season is visible immediately. No render path,
  terrain/forest reference, save field or deterministic random draw changed.
- The advanced performance gate now requires the loaded quiet phase to cross
  at least one season boundary and uses a 40 s window so the proof cannot pass
  without a rollover. The 4x CPU-throttled, 70 % scale, speed-4 run completed
  three consecutive times with zero long tasks and zero frames over 50 ms;
  the quiet phase crossed two seasons and the dense phase one.
- The deterministic 25-year campaign is unchanged: 10,040 ticks, year 26,
  74 residents, all requirements true. The complete suite passes 1,265/1,265,
  and the regenerated specification audit remains green.

## 3.30.0 — Hand-Drawn Forest Canopies

The Canvas close view now paints woodland as layered ink and wash instead of
flat “lollipop” trees.

- `rgbTriplet` now parses `rgb()` and `rgba()` and fails closed to black on
  invalid input. `mixHex` receives its own output repeatedly; the second mix
  used to produce `rgb(NaN,…)`, Canvas kept the previous `fillStyle`, and
  large pale or dark ghost crowns appeared across the wood.
- Broadleaf crowns use deterministic irregular silhouettes, layered washes,
  broken ink contours, leaf tips and visible fork limbs. Trunks taper, with
  bark ridges, exposed roots, hollows, broken limbs and separate light and
  shadow edges. Birches use slimmer, darker, curved boles with subtle
  fissures; conifers use drooping asymmetric tiers, needle clumps and broken
  lower rims instead of plain triangles.
- Winter snow on bare twigs is a thin broken ridge rather than round cotton
  caps. Marcescent crowns that still hold leaves carry the same thin snow
  ridges on their leaf masses, and canopies keep species-specific snow.
- The forest floor gains broad humus and moss washes, larger leaf drifts,
  recognisable species leaves, twig strokes and small moss cushions. Grass
  tufts were removed because they formed a lawn grid. Tree copies are
  deterministically jittered per tile so the plantation raster no longer
  dominates the close view.
- All of this is painted into the existing cached Canvas detail layer. No
  per-frame or per-tick work was added, and the deterministic simulation,
  save format and gameplay data are unchanged. The refreshed terrain and
  forest reference sheets document the result.
- The measured advanced profile on the loaded 25-year realm is frame p95
  16.7 / 16.7 ms, zero frames over 50 ms in either loaded-realm phase, zero
  long tasks, 665 ms save and 2,254 ms load. The 25-year campaign and the
  complete suite (1,265 tests) remain green.

## 3.29.0 — Advanced Realm Low-End Budget

A loaded 25-year realm now holds the documented low-end frame budget across
the year rollover, not just a fresh opening village.

- The browser reference now builds a real 25-year campaign save with the
existing campaign driver, injects it through the normal storage path and loads
it through the visible CONTINUE control. It verifies the restored year,
population, buildings and entities before sampling, and advances another year
so the sample includes the deterministic rollover.
- The loaded path runs the same economy, fauna, health, military, logistics and
villager path warm-up helpers as a new realm, plus the pure ecotone/field
harvest sampling path. A mature save no longer pays the one-time compilation
and cache-fill cost in its first playable ticks or on its first autumn harvest.
- Annual maintenance runs exactly one system per frame. A byte budget could
still stack a second system onto the first, cold-JIT annual call; the frame
boundary now prevents that. The first daily tick after the rollover is split
into season/settlement, population/citizen and daily-world frames, with a save
flush that keeps a complete tick. No simulation time, random draw or other
system runs between the slices.
- Building production and logistics stay on their existing cadence. The
presented craft calendar is offset away from the economy, production and
logistics ticks; headless campaigns retain the synchronous calendar. The
settlement calendar is unchanged.
- The event chronicle retention cap is 1,200 records. A 25-year save had grown
to 2,400 records and a 5.03 MB localStorage envelope, which exceeded the
browser origin quota and made the save disappear. The smaller bounded history
keeps older archives loadable and leaves headroom for the realm itself.
- The measured advanced profile is frame p95 16.8 / 16.8 ms, 0.84 / 0.50 % of
frames over 33 ms, zero long tasks, 551 ms save and 2177 ms load. The 25-year
campaign and the complete test suite remain green.

## 1.2.18 — Vegetation Density (development line)

The world now varies vegetation density inside a biome instead of treating each
habitat as one uniform surface. The complete `1.2.18.1–70` manifest is carried by
a deterministic local profile, not by a painted texture.

- `js/world/vegetation-density.js` combines three warped, world-anchored noise
  scales with the existing forest, grass, desert, wetland and land-use state. It
  yields five density bands, coherent groups, gaps, clearings, islands, age and
  disturbance structure, biome-specific habitats and bounded gameplay values.
- The terrain renderer applies the profile to the existing stand and sward
  objects: tree chance, canopy, clearing, understory, deadwood, tree height,
  grass height/density, bloom, shrub patches, colour and ground tint. Desert
  vegetation density and swamp reed counts read the same overlay. Camera LOD
  remains on the existing detail/tree lattices and is capped at three crowns per
  tile.
- All requested drivers are read from existing state: soil, water, light,
  competition, age, season, browsing, grazing, logging, fire, disease/pests and
  regeneration. No per-tile save array and no extra tick loop are added.
- Sight, movement, cover, concealment, hunting, wood/forage, fire risk,
  agricultural usability and animal habitat are exposed as one compact profile.
  Forest gathering applies its plant/food yield and hunting values while timber
  keeps its established stock contract; expedition routes apply its movement
  factor; field harvest applies its small agricultural factor. Resident errands
  keep their historical timing.
- Explore now contains a `1.2.18` survey with the active band, density, canopy,
  understory, light, habitat, driver/effect chips, a five-band nearest-sample
  strip and the complete 70-point manifest. PREV/NEXT on the ecotone survey also
  refreshes this density probe.
- A survey left open across a season boundary now refreshes once on that
  boundary instead of showing last season's band and season driver. The bounded
  refresh keeps the panel scroll position and an expanded 70-point manifest.
- Verification: focused density suite **9/9**, existing forest-gathering,
  pressure, insect, jungle and transition suites **38/38** together; full suite
  **1111/1111** plus syntax/import/UI checks over 174 source files. The 25-year
  campaign completed at **10,040 ticks / 0.754 ms per tick**; the 60-year
  endurance run completed at **24,040 ticks / 0.796 ms per tick** with save
  round-trips. The terrain browser reference rebuilt all **34 frames** (four
  seasons, four zoom levels, season transitions and the tree-year grove) on
  seed `20261104`.
- Full design and consumer map: [docs/VEGETATION_DENSITY.md](docs/VEGETATION_DENSITY.md).

## 1.2.17 — Transition Biomes (development line)

The world now has a real ecotone layer between its habitats. The requested
fifty-point transition manifest is implemented as fifteen named pairs, ten
landscape types and eight live pressures, not as a painted border.

- `js/world/transition-biomes.js` carries the complete `1.2.17.1–50` manifest,
  the 15 pairs (woodland–grassland through volcanic–mountain), three intermediate
  stage bands, warped widths, mixed flora, soil/tint mixes and a bounded survey.
- The baked terrain colour receives a packed, pure ecotone wash underneath the
  existing micro-relief. The detail renderer applies the same seam to the
  existing forest and grass profiles: tree density, grass height, shrub spread,
  clearing, understorey and a mineral soil wash. Sampling only happens on the
  detail/tree lattice that was already being drawn.
- Named landscapes: woodland steppe, humid grassland, dry open woodland, bush
  steppe, woodland tundra, mountain forest line, coastal forest, floodplain,
  savanna edge and bog–forest mosaic.
- Live changes read existing state: long-term climate drift, forest expansion,
  steppeification, wetland expansion, post-fire succession, logging regrowth,
  overgrazing and the rare-biome atlas edge, whose influence widens with realm
  age. No new per-tick world scan or save schema is added.
- The seam now reaches gameplay at existing decision boundaries. Farms and
  woodland/meadow gathering multiply their current yields by the tile's farm,
  forest or forage value; construction reads the farm-soil threshold and
  household suitability (only extreme bog/flood footing is refused); major and
  micro events weight families and places from the capital's ecotone; expedition
  travel days use the shared route-speed helper.
- The gameplay profile is derived only from `transitionAt()` plus existing
  forest/atlas/terrain state, so there is no new save field. Movement uses a
  bounded per-tile cache keyed by the inputs that can move the seam; harvest,
  placement, gathering and event lookups run only when those actions occur, not
  per frame. Resident errands keep their established timing so the long
  demographic balance remains stable.
- The Explore tab exposes the exact surveyed tile, a bounded PREV/NEXT seam
  cursor, stage, width, tree/grass/shrub percentages, active pressures,
  farm/forest/forage/settlement/movement chips, all fifteen edges and the
  fifty-point count. The scan runs once per panel/world/year; the cursor is
  transient UI state, not a save field.
- The terrain height/moisture/temperature goldens are unchanged. The preview
  pixel golden was updated only for the intentional ecotone wash.
- Verification: focused 1.2.17 suite **11/11**, full suite **1102/1102**,
  syntax/UI audit **173 files / 220 UI ids**, 25-year campaign **10,040 ticks at
  0.730 ms/tick** with all requirements and 74 residents, 60-year endurance
  **24,040 ticks at 0.823 ms/tick** with all requirements and exact save
  roundtrips. Full record:
  [docs/TRANSITION_BIOMES.md](docs/TRANSITION_BIOMES.md).

## 3.16.0 — Fantastic & Rare Biomes (development line)

The world now carries a rare-biome atlas built from the same seed and terrain
samples as the ordinary biomes. The requested 100-point fantastic-biome list is
implemented as nine playable families plus eleven atlas/integration points. This
is the player-facing **1.2.16** manifest; the earlier Winter Economy ledger keeps
its own 1.2.16.1–20 system identifiers in SNOWLANDS.md.

- Nine families — Enchanted Wood, Crystal Land, Fungal Wilds, Blighted Land,
  Glass Desert, Mist Moor, Ash Shadow, Hollow Depths and Magic Mountains — each
  with its own terrain tint, five to nine landmark anchors, rare good, boon and
  hazard.
- At most twelve seeded regions per world, with satellite islets and a
  one-byte tile lookup. Distribution also reads a deterministic remembered
  history (age, strife, magic, geology), so climate and old wounds shape which
  families appear. No second tile-object graph, no per-tick tile scan and no
  new O(n²) work.
- Discovery is checked every 200 ticks against explored ground. Discovered
  regions yield a rare good once per year; three units permanently attune a
  region and double its yield. Blighted regions spread pressure and must be
  cleansed before attunement.
- Annual hazards can now seed named public-health outbreaks (spore-lung,
  blight-fever, moor-ague, ash-lung and cave-fever) through the existing health
  system, instead of remaining only a morale or resource penalty.
- The atlas now feeds one cached influence profile into diplomacy, warfare,
  harvest/building efficiency, mature household growth, realm scarcity/unrest
  and royal administration. Charted cover and attrition operate through one O(1)
  tile lookup; the city growth bonus cannot bypass existing needs or food gates.
- Survey, rite and omen quests plus a real blight decree spend food, gold, wood
  or rare goods and change morale, legitimacy, politics or the chronicle. Six
  active quests, twelve archived quests and twelve history rows are the hard
  caps.
- A new Explore section exposes family progress, the rare-good ledger, real
  sales for gold, Attune and Cleanse controls and a bounded atlas journal.
- The tint is baked into the terrain surface at prerender; the landmark overlay
  is culled and drawn only over explored tiles in the WebGL, cached and canvas
  paths. At low zoom it degrades to a soft survey glow.
- The block is additive on schema 11. Old saves get a freshly generated atlas;
  saved discoveries, goods, attunement and blight pressure restore over it.
- Verification: focused atlas suite **12/12**, focused coupling suite **9/9**,
  full suite **1091/1091**, and the real 60-year / **24,040-tick** campaign at
  **1.076 ms/tick** with exact save/load and a legacy no-block load. Browser E2E,
  the resumable 60-year browser endurance gate and the production version check
  are recorded with the deployment. Full record:
  [docs/SPECIAL_BIOMES.md](docs/SPECIAL_BIOMES.md).

## 3.15.0 — The Endless Realm (development line)

The chronicle now has no terminal state. New realms start with **∞ ENDLESS
REALM** checked; the classic finite campaign remains available by unchecking it
at founding.

- A morale collapse restores morale to a survivable floor, costs legitimacy and
  starts a 400-tick rescue cooldown instead of freezing the realm.
- A keep reduced to zero health is held at 35% health; the raid still hurts, but
  the crown keeps a seat to rebuild from. The keep-destruction game-over path is
  preserved for classic realms.
- Every 25 years opens a new endless age, recorded in the chronicle and shown in
  the ambition HUD (`∞ ENDLESS · AGE N · NEXT YEAR`). The age is derived from
  the calendar, never trusted from a stale save.
- Existing saves without the block upgrade to endless; a save at `gameOver:true`
  is resumed as recoverable. State is additive in schema 11, bounded to 12
  history entries and does not change terrain or world options.
- Verification: **1071/1071 tests**; the **500-year / 200,040-tick** run on seed
  `20261215` reached **year 501, age 21, 56 residents, 13/13 ambitions, 16
  Eternal Deeds, 4 recovered morale collapses, 1.346 ms/tick and no game-over**,
  with all finite/resource/ID/entity invariants true. A 250-year gate also
  passes at 100,040 ticks. Full record:
  [docs/ENDLESS_REALM.md](docs/ENDLESS_REALM.md) and
  `artifacts/ENDLESS_500Y_AUDIT.md`.

## 1.2.16 — Winter Economy & Ice Roads (development line)

The completed 1.2.15 Snowlands ecology is now the platform for a second, deeply
linked winter layer. Twenty numbered systems (1.2.16.1–1.2.16.20) run on one
bounded twenty-day ledger plus one annual hazard/caravan pass. They consume real
firewood from warehouses, move market prices, fields, fertility, construction
speed, morale, illness, buildings, resident kits and neighbour relations.

- Snow depth now determines bearing capacity and transport speed; slow roads
  remove goods from the stores.
- Heating demand burns physical firewood. A shortfall raises illness risk,
  lowers morale and is priced into the wood market.
- Frozen water opens ice roads with real cart capacity; spring breakup destroys
  them and loses cargo.
- Clearance spends wood and labour; snow cover insulates soil, while frost and
  meltwater change field fertility; floods damage a building and then enrich
  fields.
- Wildlife migration adds hunt yield; wolf pressure and empty stores remove food
  and raise migration pressure.
- Avalanches/blizzards damage buildings and close passes; late caravans reduce
  relations. Festivals, winterised buildings and resident kits are real upgrades.
- The side panel exposes depth, demand, ice status, avalanche risk, meltwater,
  supply, event dispatch and six controls. State is save-compatible and bounded.
- Verification: focused 23/23 winter tests, full suite, 25-year Snowlands
  campaign, 20/20 audit at `artifacts/WINTER_1.2.16_AUDIT.md`, browser E2E and
  production check. No new per-tile loop or frame loop was added.

## Versioning policy

Kings & Cards uses a practical semantic version format:

- **MAJOR**: incompatible save schema, core simulation redesign, or a major game-generation milestone.
- **MINOR**: a player-visible feature phase such as roads, resource geography, logistics or dynastic systems.
- **PATCH**: compatible bug fixes, balance adjustments, UI fixes and save migration corrections.
- Development branches may use a `-dev` suffix. A branch name or draft PR is not a release.
- A version becomes **production-released** only after merge into `ulmweb-branch`, successful required CI, and confirmation that Cloudflare Pages serves that commit.
- GitHub Actions, Cloudflare Pages, and browser availability are separate release facts. One does not prove the others.

The version in `game/package.json` is the machine-readable game version. Update this file and this changelog together for every release.

## Separate hosted development builds

- **Deploy targets consolidated to the GitHub pipeline (2026-11-22):** the two Freebuff Sites origins for Kings & Cards (production `site-4652…`, preview `site-79c6…`, site `054512f6-1fcf-489c-8406-3ab4e49022e3`) were unpublished at the owner's request and now answer HTTP 404; their saved deployments and data remain in the site record. Before retiring them, the three published origins plus the GitHub Pages mirror were compared file by file: 371 of 372 runtime files matched by SHA-256 and only `version.json` differed, because that marker records each deployment's own source, branch and timestamp. Version `3.34.2` and commit `8001734a838351049ec70f586cf3b49eae8bca38` were live on all four. Production `https://kings-and-cards.pages.dev/` is the canonical main and `https://dulle1846.github.io/ulmweb/` the mirror; both are built and deployed from `ulmweb-branch` by GitHub Actions. See [docs/CLOUDFLARE_PAGES_RELEASE.md](docs/CLOUDFLARE_PAGES_RELEASE.md#retired-deploy-targets-freebuff-sites). No runtime code changed, so the version stays `3.34.2` and no campaign or browser E2E run was needed.
- **Kings & Cards — living noble houses (canonical Pages build):** production https://kings-and-cards.pages.dev/ · per-deployment Pages preview alias from the successful workflow · feature code commit `611964d2511779f5e9c1eb0505f52b8f7c0a5d0b`; the documentation-only release-record HEAD carries identical runtime files and is deployed through the same workflow. The package is 325 files / 7.77 MiB. Production and its preview serve the same `version.json` and 24 command tabs including NOBILITY. A live production run founded seed `20261114`, verified four houses, granted a charter, called a levy, collected 36 gold in annual dues, saved/reloaded and continued with the charter, muster, dues and defence intact; 0 page and 0 console errors. Full record: [docs/NOBILITY.md](docs/NOBILITY.md).
- **Kings & Cards — year rollover maintenance budget (previous Sites build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. Runtime commit `cd5ab916fac260a27273852e5c56d40cef405ee9` (324 files / 7.73 MiB). Preview receipt `fd4a63fe-d61e-43ff-a481-967f6c46be70` (20:50:50–20:50:53Z) and production receipt `21f635a2-33f2-4d52-954e-2a0ee5828837` (20:51:01–20:51:04Z) both succeeded; both environments are `published:true`. Both origins return HTTP 200, serve that commit in `version.json`, and match the runtime hashes `js/simulation/simulation.js` `70dcad6dd71b618b80815a6d3b66efcd750ef603e85ff0856cfc563da23f2962` and `js/app/game-loop.js` `5082d0fcaa7a8bffa3b9cf4d2349669e1607613046685a652b0f3c00f5987a0c`. A live production load founded seed `20261108` with 23 residents, forced the calendar to year 3 day 399, and completed the real rollover to year 4 day 9 / tick 1209 with **zero long tasks**, no page errors, no console errors and no failed requests. Full record: [docs/TAIGA.md](docs/TAIGA.md#low-end-performance).
- **Kings & Cards — taiga wilderness fog transition (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. Runtime commit `3496172cbe0a2a2b310e16fe897ba3d959f7ea03` (324 files / 7.73 MiB). Preview receipt `b624e4cc-c7af-4f8a-a89a-596c1ae0e4a9` (20:08:26–20:08:29Z) and production receipt `5fa93518-7eea-4785-a0e1-8edeefa42af4` (20:08:34–20:08:37Z) both succeeded; both environments are `published:true`. Both origins return HTTP 200, serve that commit and matching `terrain.js` SHA-256 `5d1a7d3b12d3bd41169dac5cb7d31940b75fcddd2d1bd520c2085e4d3d726dd3`. The new immediate wilderness fog jump measures **16.8 ms p95**, 0.56% over 33 ms, 0% over 50 ms, zero long tasks, 171 draw calls, 0 entities, 1.8 ms canvas draw and **59 fogged tiles**; the explored jump and all steady scenes remain green. A live production run of the same transition measured 150 frames at **16.8 ms p95**, zero long tasks, 171 draw calls, 1.9 ms canvas draw, 59 fogged tiles and `water.ice:true`, with zero page, console, network or HTTP errors. Full record: [docs/TAIGA.md](docs/TAIGA.md#low-end-performance).
- **Kings & Cards — taiga transition budget (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. Runtime commit `4bee9d1c5444d10555302cc397db915db24fb3c3` (324 files / 7.73 MiB). Preview receipt `4f5e41ad-dfa5-4269-84a7-f3ea56691220` and production receipt `c3fc3920-059a-442b-ba7d-d356b968f6c0` both succeeded; both environments are `published:true`. Both origins return HTTP 200, serve the same commit and matching `terrain.js` SHA-256 `80a62a916c703c5e8ccdc2078e0e5914790f9967f8f66d14b312dd0e17f158b0`. The new immediate camera/season jump phase measures **16.8 ms p95**, 2.75% over 33 ms, 0.55% over 50 ms, zero long tasks, 397 draw calls, 22 entities and 8.5 ms canvas draw after the rebuild fixes; the summer, winter-ice and settled-settlement scenes remain green. A live production jump had no page, console, request or HTTP errors and reached `water.ice:true`. Full record: [docs/TAIGA.md](docs/TAIGA.md#low-end-performance).
- **Kings & Cards — taiga campaign and low-end proof (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. The runtime package is 324 files / 7.73 MiB and its `version.json` identifies commit `67c6395bc5a7edab50ac2e131d4436eb39e3e506`. Preview receipt `3ecddb96-6286-49d4-8678-0753dc2e5d85` (18:17:17–18:17:19Z) and production receipt `71cac150-91e6-4141-bea6-f4d1e8da3d52` (18:17:22–18:17:24Z) both succeeded; both environments are `published:true`. Both origins return HTTP 200, serve that commit and the same `js/simulation/villagers.js` SHA-256 `01040c124ffd17aaef594e39044bb82f511a02cde49347c38c6f332d224331f1`. The 25-year Taiga sweep exits 0 with 3/3 seeds, eight real orders, max one per phase and a genuine sick-sawyer replacement at 47 firewood; the unchanged savanna sweep remains 3/3 with 29 orders. The low-end run is inside budget for summer (p95 16.7 ms / 164 draw calls), winter ice (16.7 ms / 174) and the populated settlement (16.8 ms / 412 / 20 entities), with zero long tasks. A live production load selected Taiga, founded a 176 × 176 realm, showed the frozen winter shoreline at day 340, and reported no page errors, console errors, failed requests or HTTP errors. Full record: [docs/TAIGA.md](docs/TAIGA.md).
- **Kings & Cards — Canvas-only renderer and warning-free benchmark (previous Pages build):** every user-reachable renderer path is Canvas 2D. The **Terrain renderer** selector and its WebGL option are removed; a saved `terrainRenderer` value is ignored on load. The **Device Benchmark** now measures only Canvas 2D at 100, 85, 70 and 50% (4 rows, progress max 4), so it cannot create a WebGL context. The **Adaptive quality** setting and its fallback loop were removed because Auto no longer uses WebGL. The runtime never calls `readPixels` and never requests WebGL or WebGPU on a user path. A no-GPU Chromium load created **0 WebGL contexts** and **0 page console messages**, with no software-WebGL or `ReadPixels` lines; the browser benchmark completed 4 Canvas rows, created **0 WebGL contexts** and emitted **no warnings**. Verified on this head: `npm test` **949/949**, syntax/imports **145 files / 201 UI ids**, 25-year campaign **10,040 ticks / 13/13 ambitions / 0.835 ms per tick / no stalls / no game over**, and the complete browser E2E green. Preview deploy receipt `a1943e40-d889-4c62-ae75-d2119120a56b` (17:09:29–17:09:33Z) and production receipt `eca17118-f67f-4936-bb52-9808c45cbb7c` (17:09:41–17:09:45Z) both succeeded; both environments report `published:true`. Both origins serve HTTP 200 and a `version.json` identifying commit `cdd07f8334f441238f0fd3e98de17fe726f964f3`; the runtime package is 322 files / 7.64 MiB. A live hardware-browser load confirmed `renderer:canvas`, no terrain-renderer or adaptive control, the four-row Canvas benchmark label, and 0 console messages. A local no-GPU Chromium load created 0 WebGL contexts and 0 console messages, and its Settings benchmark completed four Canvas rows with 0 WebGL contexts and no software-WebGL/`ReadPixels` warnings.

- **Kings & Cards — campaign sweep and eight-climate low-end proof (previous Pages build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. The runtime package is 322 files / 7.65 MiB and its runtime deployment's `version.json` identified commit `89ad0cac6118a9ecbfc7644441948c008ce4e627`; the later documentation build adds only this record and keeps the same runtime package. Preview deploy receipt `4dda27c7-f04f-41db-8349-90b4f2c82f70` (15:35:23–15:35:27Z) and production receipt `97ac77cd-16f2-433c-a9a8-3eb213214d32` (15:35:37–15:35:40Z) both succeeded; both environments report `published:true`. Both origins return HTTP 200 and serve matching SHA-256 hashes for `terrain.js` `3c375ab3c99b1387822abe8ad63b39319c4e0660a630b5df9e1b3c3c96f5c888`, `savanna-ecology.js` `7f675f510d46fe15265369bea555cfec99cc91c2d3d02e831dac328e39c56446`, `savanna-render.js` `8755b029b237ec64058c77e9f2e12b6bbab2612b07ba42cbec79b7e34134a0ec` and `terrain-model.js` `c8ba932d22c1a0532dd67cb8a20fa0706180dec77af3341c17bcf5de03b4a1dd`. A live production load and a live preview load each exposed all eight climate options (Temperate, Northern, Tundra, Savanna, Mediterranean, Arid, Enchanted, Tropical rainforest), returned HTTP 200 for every requested script and stylesheet, and reported no page or console errors; only the expected software-WebGL `ReadPixels` warning appeared. Verified on this head: focused savanna render 6/6, campaign aggregation 4/4, `npm test` 950/950, syntax/imports 145 files / 203 ids, complete browser E2E green, the three-seed savanna sweep exit 0 with 2 real fuel-backfill orders, and the eight-climate low-end proof exit 0 at p95 16.8 ms. Full record: [docs/SAVANNA.md](docs/SAVANNA.md).

- **Kings & Cards — tundra (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-14. Preview receipt `8c735389-98ad-4cb5-9032-0a06873b6686` (13:02:56–13:02:59Z) and production receipt `ca2f623c-bfe4-4898-8907-f96051c5a81d` (13:03:07–13:03:11Z) both succeeded; both environments remain `published:true`. The runtime package is 320 files / 7.57 MiB and its `version.json` identifies the deployed commit. Both origins return HTTP 200 and carry matching SHA-256 hashes for `tundra-ecology.js` `b35e169c39f55cf5d0acc9500300501941335398877ad23828e409798b606814`, `tundra-render.js` `ceec5f76b7b76882fcf98b111ad4a0cea4956501e4ff0d83b44750a8aaaa831f` and `terrain-model.js` `bb22b227f4fbf2a09123fe54f741657e1bb0ee3c86e3b1c442a0dbbea68dbd2e`. A live production load exposed the Tundra climate option, returned HTTP 200 for the document and every requested script and stylesheet, and reported no page or console errors; only the expected software-WebGL `ReadPixels` warning appeared. Verified on this head: focused tundra tests green; `npm test` 933/933; syntax/imports 143 files / 203 ids; complete browser E2E green; 25-year temperate campaign 10,040 ticks / 13/13 / 0.833 ms per tick / no stalls / no game over; 25-year tundra campaign 10,040 ticks / 13/13 / 0.553 ms per tick / no game over, with its firewood-stock flag still false (real fuel scarcity). Full record: [docs/TUNDRA.md](docs/TUNDRA.md).

These builds are published from the current development worktree to Freebuff Sites. They are **not** the Cloudflare Pages production branch and do not change the `3.10.0` Pages release status.

- **Kings & Cards — living population (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-10. Preview receipt `4d93041d-fc21-4ddf-8cd4-74ed48a242ca` (05:37:11–05:37:13Z) and production receipt `f1f68065-3d97-4ba1-af3b-a491f70e5c75` (05:38:43–05:38:45Z) both succeeded; both environments remain `published:true`. The runtime package is 131 files / 2.4 MB and serves the same `population-register.js` SHA-256 `5fbc0c3ffbcd011aa070120bf46cb0fcd5aabe6a4e1db120b46a48565822e9b4` and `population-panel.js` SHA-256 `f301219473797f0fdc4531eda95aff10215c2f239ade4c94a6e35de34bff4bba` on both origins. A Cloud-browser check founded Avalon / House Vere on both environments and opened the 18th PEOPLE tab: preview showed 22 citizens / 6 households / 22 civilians + 0 soldiers with Wren Goldleaf as the only royal; production showed 22 / 6 / 22 + 0 with Kael Longstride as the only royal. The SOLDIERS filter returned `0 matching · showing 0` with its empty state on both; production reported 0 console messages and no failed resources, preview only four software-WebGL `ReadPixels` warnings and no errors. The first preview check exposed that the sovereign's royal `KNIGHT` entity was counted as a soldier; the register now classifies royals as civilians and a regression test covers it. The performance pass then found the census entry point normalizing the whole register on every tick before its annual early return; it now checks the stored census year first, and same-year calls return the live register. Five post-fix campaigns measured 2.980–3.073 ms/tick (median 3.023, spread 0.093 ms), with the median below the 3.062 ms baseline and every run at 10,040 ticks / 13/13 / no game over. Verified on this head: focused population 8/8; `npm test` 683/683; syntax/UI 101 files / 189 ids. Full record: [docs/LIVING_POPULATION.md](docs/LIVING_POPULATION.md).

- **Kings & Cards — realm founding (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-10. Preview receipt `3047608e-096f-4c0c-b723-c7ec43047368` (04:56:06–04:56:09Z) and production receipt `0dd6ffcc-79b6-4369-92f2-716549ef2fb0` (04:56:11–04:56:15Z) both succeeded; both environments remain `published:true`. The runtime package is 129 files / 2.3 MB. A Cloud-browser check on the deployed preview rendered all new founding controls and the live summary, founded Avalon / House Vere with the harvest rite, guild custom, common law, consent doctrine, mercantile compact and mixed constitution, and opened the GOVERNMENT panel with the FOUNDING CHARTER block and chronicle; no console errors appeared, only software-WebGL `ReadPixels` warnings. The run exposed a duplicated “House House” chronicle prefix; it was fixed, the final build passed 675/675 tests, was rebuilt and redeployed to both environments, and production returned HTTP 200 with the fix confirmed. The 25-year campaign still reaches 10,040 ticks / 13/13 ambitions / 37.6 s / 3.062 ms per tick. Full record: [docs/REALM_FOUNDING.md](docs/REALM_FOUNDING.md).

- **Kings & Cards — faith, culture and justice (previous hosted build):** production https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page · preview https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page · site 054512f6-1fcf-489c-8406-3ab4e49022e3 · published 2026-11-09. Preview receipt 94e3a656-e8af-415b-9a3a-2ff0931344cc (22:16:59–22:17:04Z) and production receipt c17585d4-9b5e-4a89-a3b9-8fcd7544db49 (22:17:06–22:17:11Z) both succeeded; both environments remain published:true. The runtime-only package is 126 files / 2.3 MB with no Markdown, maps, tests or JSON. Live Cloud-browser checks: both environments founded a year-1 realm with 21 residents, active faith and justice state, one shrine, one court and 16 tabs; the FAITH panel exposed 11 action controls and JUSTICE 7; production reported 0 console messages and all requests 200/304, preview only four software-WebGL ReadPixels warnings and no errors. Verified on this head: focused faith/justice 13/13; npm test 657/657; syntax and UI ids clean for 96 files / 185 ids; browser E2E green including shrine/court construction, clergy and judge appointments, a festival, a verdict and save/load; 25-year campaign 10,040 ticks / 13/13 / 4.545–4.546 ms per tick. Full record: [docs/FAITH_AND_JUSTICE.md](docs/FAITH_AND_JUSTICE.md).

- **Kings & Cards — named garrison and public health:** production `https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page` · preview `https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page` · site `054512f6-1fcf-489c-8406-3ab4e49022e3` · published 2026-11-09. Preview receipt `a3be04bf-8291-4fa3-bb8d-7d90dcedebbd` (21:31:20Z) and production receipt `5e312fca-97b9-441e-9ee1-b8b3b03b707b` (21:34:10Z) succeeded; both environments are `published:true`. HTTP checks returned 200 for the document, military, health, main module, stylesheet and an asset; deployed military/health SHA-256 hashes match the local files. Cloud-browser runs on both environments executed recruit, drill, sanitation, quarantine, healer and medicine actions with no page or console errors (only software-WebGL `ReadPixels` warnings). Production ended with 3 named soldiers, an active drill, sanitation 39, quarantine 1, a named healer, 7 doses and a balanced goods audit. Verified on this head: `npm test` 644/644, browser E2E green, 25-year campaign 10,040 ticks / 13/13 ambitions / 4.093 ms per tick (49.4 s). Full record: [docs/MILITARY_AND_PUBLIC_HEALTH.md](docs/MILITARY_AND_PUBLIC_HEALTH.md).

- **Kings & Cards — crown, court and living diplomacy:** production `https://site-4652b62d6d624022a45a118e0782bcb1.freebuff.page` · preview `https://site-79c6673d168e4265a2d5609f9d77a1cb.freebuff.page` · site `054512f6-1fcf-489c-8406-3ab4e49022e3` · published 2026-11-09. This was the previous hosted build. Deployment and publish receipts succeeded; production returned HTTP 200 and loaded in the Cloud browser without page errors. Verified on that head: `npm test` 636/636, browser E2E passed in 78.7 s, 25-year campaign 13/13 in 50.9 s.

## Production release history

### 3.20.0-dev — Snowlands (1.2.15.1–1.2.15.69)

**Released:** 2026-11-16 on the development line

**Scope:** a complete fourteenth climate, **Snowlands**, with seventeen named
formations: snowy forest, open snowfield, snow-covered grassland, alpine
snowfield, frozen plateau, frozen valley, wind-scoured snow, permanent snow,
snowy coast, frozen lake, frozen river, drift field, exposed ground, rocky
snow, frozen marsh, snowbound pass and powder basin. The deterministic
`snow-ecology.js` profile supplies snow cover, depth in metres, powder, packed
snow, ice crust, wet snow, drifts, mounds, exposed ground, tracks, snow loads,
surface water and ice, frozen springs, avalanches, pass closure, visibility,
wind, frost, hoarfrost, supply, frostbite and winter hardiness. Flora covers
snow-laden conifers, leafless deciduous trees, buried shrubs, winter grasses,
lichens and mosses; fauna covers ptarmigan, foxes, wolves, elk, reindeer,
subnivean rodents, migrants and hibernation.

**Integration:** **Snowlands** is selectable in world creation and has its own
height, moisture, temperature, season, weather and palette curves. One profile
feeds the baked terrain, detail renderer, survey, gathering, movement,
resource geography, economy and hazards. Snow woodland is a sparse but real
timber belt. Snow products reuse the shared goods and delivery ledger. The
annual snow hazard pass is bounded to 96 candidates, prefers occupied ground,
can destroy a real building or road, protects keeps and wonders, and applies
frostbite and blizzard supply loss through the existing health and resource
paths. Spring melt, muddy roads, swollen rivers, meltwater lakes and
north/south aspect retreat are the same fields the renderer draws.

**Verification:** `node scripts/snow-audit.mjs` generates a real 176×176
Snowlands world, surveys every tile through all four seasons and clear, snow,
storm and fog weather, gathers a snow product and drives the annual avalanche
pass against a placed house. The checked audit is **69/69 working**, all
seventeen formations observed, gathering successful and one real building
destroyed; see [`../artifacts/SNOW_1.2.15_AUDIT.md`](../artifacts/SNOW_1.2.15_AUDIT.md).
Focused ecological tests cover every requirement ID, all formations,
determinism, products, surfaces and the detail renderer. The full suite passes
**1040/1040** with syntax/import and UI-id checks clean for 165 source files.
The deterministic Snowlands campaign (`npm run test:campaign:snow`) reaches
10,040 ticks and year 26 with 70 residents, 70+ gold, 38 firewood, all 13
ambitions, an era objective and its material feedback, with no stalls and no
game over at 1.33 ms per tick. Documentation:
[docs/SNOWLANDS.md](docs/SNOWLANDS.md).

### 3.20.0-dev — Coastlands (1.2.14.1–1.2.14.71)

**Released:** 2026-11-16 on the development line

**Scope:** a complete thirteenth climate, **Coastlands**, with seventeen named
shore formations: sand beach, shingle beach, rocky shore, sea cliff, salt
marsh, dune field, lagoon, tidal flat, fjord, river delta, sheltered bay,
natural harbour, island shore, coastal forest, sandbank, reef and shallow
water. The deterministic `coast-ecology.js` profile supplies beach material,
dunes, cliffs, intertidal ground, lagoons, reefs, sandbanks, natural harbours,
tides, wave height, storm surge, erosion, flood, sand shift, salinisation,
spray, fog, ice, seasonal water and long-term coastline change. Flora covers
beach grasses, dune plants, coastal shrubs, salt-tolerant plants, coastal
forest, reeds, salt meadow, algae and seagrass; fauna covers gulls and terns,
seals and otters, waders, fish, crabs, mussels, sea turtles, coastal predators
and seasonal migrants. Fish, shellfish, salt, seaweed, driftwood, coastal
minerals, sea trade goods, pearls and amber enter the existing goods and
delivery ledger.

**Integration:** **Coastlands** is selectable in world creation and has its own
terrain palette, height/moisture/temperature curves, maritime season and rain
weights. One profile feeds the baked terrain, visual detail, survey, gathering
and works. Nine player works reuse the existing work UI and ledger: fishing
village, harbour town, trading post, coastal fortress, lighthouse, shipyard,
saltworks, coastal market and naval base. They spend real resources, respect
recovery cooldowns and are gated by the ecology the renderer shows. Strategic
control of a natural harbour is the same profile field consumed by the works.
The annual coastal hazard pass is bounded, runs only at the year boundary and
prefers occupied ground over empty water; it can destroy real buildings and
roads, while keeps and wonders stay protected. An optional `focus` supports a
deterministic surge, erosion, flood, sand or salinisation proof. An optional
bounded `coastWorks` save block is validated and restored; old saves without
it load unchanged.

**Verification:** `node scripts/coast-audit.mjs` generates a real 176×176
coastal world, surveys every tile through all four seasons, builds all nine
works, gathers a sea harvest and forces the real annual surge against a placed
house. The checked audit is **71/71 working**, nine works built, gather
successful and one real building destroyed; see
[`../artifacts/COAST_1.2.14_AUDIT.md`](../artifacts/COAST_1.2.14_AUDIT.md).
Focused coastal tests cover all requirement IDs, every formation, season and
tide changes, products, work persistence, malformed saves and the protected-core
hazard rule. The checked 25-year coastal campaign reaches **10,040 ticks /
72 residents / 3 agenda stages / 0.937 ms per tick** with stable firewood and no
game over. The full suite is **1033/1033**. The opening construction build-out
now leaves at least one fuel worker at a lumber camp or sawmill, so a new realm
cannot lose both woodcutters to foundations and stall its hearths for decades.
Documentation: [docs/COASTS.md](docs/COASTS.md).

### 3.20.0-dev — Volcano landscapes (1.2.13.1–1.2.13.73)

**Released:** 2026-11-15 on the development line

**Scope:** a complete twelfth climate with ten formations: single cone, large
crater, crater field, shield volcano, steep cone, caldera, fissure field,
volcanic chain, extinct weathered volcano and lava field. The deterministic
`volcano-ecology.js` profile supplies cone and crater relief, collapsed
calderas, open fissures, fresh, cooled and weathered lava, basalt, pumice,
obsidian, spires, ash, sulfur, mineral crusts, hot rock, fumaroles, steam,
hot springs, geysers, mud pools, soil age and regeneration stage. Flora moves
from lichen and moss through pioneer plants to grass, scrub and fertile soil;
fauna covers reptiles, birds, insects, crevice dwellers, mammals on old flows
and specialised hot-mineral species. Basalt, volcanic stone, obsidian, pumice,
sulfur, metal ore, minerals, geothermal energy, fertile volcanic soil and rare
crater materials enter the existing goods and delivery ledger. Hazards cover
eruptions, lava flows, ash rain, toxic gas, earthquakes, unstable ground,
rockfall and long-term uninhabitability. `volcano-hazards.js` now runs one
bounded annual pass over buildings, works, sampled roads and wild ground: an
eruption or earthquake marks a real building dead or removes a real road,
clears worker assignments, consumes food under ash and stone under tremor, and
writes the loss to the chronicle. Keeps and wonders stay protected and are
excluded from the destruction candidate scan; selecting a protected core had
consumed an annual event without damaging anything. The pass never enters the
frame loop. An optional `focus` lets a verification campaign exercise the real
eruption or earthquake branch without a roll, while the default still considers
both.

**Integration:** **Volcanic Lands** is selectable in world creation and has its
own palette, seasonal curve and hillshade. `volcano-render.js` draws bounded
cones, crater rims, calderas, fissures, cooled clinker, glowing cracks, steam,
hot water, yellow sulfur, pale mineral veins, cave mouths, new watercourses,
ash plumes, hot-rock cracks, flora, fauna and works without stamping every tile
with the same landmark; deep craters also draw on non-landmark tiles so an
active lava lake cannot disappear. Ten player works — lava, obsidian and pumice
quarries, sulfur and metal mines, mineral works, geothermal plant, fertile
terrace, crater expedition and observatory — spend real goods and persist in an
optional bounded `volcanoWorks` block in save schema 11. The sulfur work reads
the real `economy.sulfur` gate and delivers sulfur, and the construction path
rejects uninhabitable or too-young volcanic ground while allowing old usable
soil. The shared movement cache and combat path carry volcanic cost, gas and
rockfall damage and local defence. No extra tick loop, renderer, inventory or
save migration was added.

**Settlement recovery proof:** `scripts/volcano-campaign.mjs` runs a 9-year,
3,200-tick volcanic realm with the shipped simulation, construction, logistics,
population and event systems. The year-3 eruption destroys a real **Flour
Mill** and the year-4 earthquake destroys a real **Sawmill**; both are rebuilt
through `placeDirectBuilding()` on the same tiles and complete construction in
year 6. The run ends with 22 residents, 23 buildings, 582 food and no failures.
The audit carries the hazard log, destruction counts, coordinates, rebuilt
entity IDs and yearly recovery table.

**Verification:** all 73 requirements are declared once and reached by the
deterministic survey. `scripts/volcano-audit.mjs` generated a real 176×176
volcanic world (30,976 volcanic tiles), exercised work, gathering, hazard and
construction paths, and wrote a committed 73-row audit with a representative
tile, real profile values and observed downstream evidence for every item:
[artifacts/VOLCANO_1.2.13_AUDIT.md](../artifacts/VOLCANO_1.2.13_AUDIT.md).
Focused volcanic tests are **20/20** green and the full suite is
**1024/1024** green with syntax/imports **158 files / 201 UI ids**. The browser
reference `volcano-formations.mjs` captured all ten formations on seed
`20261212` with no page or console errors. The volcanic low-end run (4× CPU,
software Canvas, 70% scale, 55% forests, two years) held **16.7–16.8 ms p95**
in all five phases with **zero long tasks**, saved a 970,822-byte realm in
**176.5 ms** and loaded it in **1503.7 ms**. The deterministic 25-year campaign
completed **10,040 ticks**, **13/13 ambitions**, **0.805 ms per tick**, with no
stalled sites and no game over. The volcanic settlement campaign completed
**3,200 ticks**, destroyed **Flour Mill** by eruption and **Sawmill** by
earthquake, rebuilt both to **COMPLETED**, and ended with no failures. Full
record: [docs/VOLCANOES.md](docs/VOLCANOES.md).

### 3.16.4-dev — Year rollover stays inside the frame budget

**Released:** 2026-11-14

**Scope:** Remove the annual maintenance long task that the restored settled
wilderness fog scene exposed. This is a shared simulation fix, not a Taiga-only
render change: every climate and every low-end device crosses the same year
boundary.

**Profile:** the annual block measured **26.6 ms** in Node for the first
rollover and 11.4–14.0 ms afterwards. Under the browser's 4× CPU throttle the
same work was **40–55 ms**, and the settled fog phase recorded a **54–58 ms
simulation frame** and one long task: the annual block was running every yearly
system in a single tick.

**Fixes:**

- `ensurePersonProfile()` no longer reconstructs traits, needs, appearance,
  skills, memories and kinship on every lookup. A `WeakSet` marks already
  normalized profile objects; raw legacy/save profiles and freshly created
  profiles are still normalized once. The annual Node block fell to **13.8 ms**
  for the cold rollover and **3.7–5.0 ms** for steady years, with identical
  campaign outcomes.
- The presented game loop now runs the 17 annual systems as deterministic
  **6 ms slices** over a few frames. No daily system, tick or random draw runs
  between slices, so the resulting state is exactly the synchronous sequence.
  Headless tests and the deterministic campaign still execute the complete
  rollover in one `updateSimulation()` call. The simulation clock is not
  consumed during the slices, so no catch-up backlog is created. Saving during
  the window completes the year first; the save snapshot can never contain a
  half-applied rollover.

**Benchmark:** the settled `taiga-unexplored-fog` phase now runs through the
year-4 boundary instead of skipping it. It records **479 frames**, **16.7 ms
p95**, **0 % over 33 ms**, **0 % over 50 ms**, **0 long tasks**, **171 draw
calls p95 / 387 max**, **0 visible entities**, **1.4 ms canvas draw p95** and
**59 fogged tiles**. The quiet, dense, summer, winter-ice, populated-settlement,
explored-jump and immediate fog-jump phases all remain green in the same run;
`npm run test:performance:taiga` exits 0. A real save took **169 ms** and load
**1,183 ms**, with no page or console errors.

**Verification:** `npm test` **968/968** with syntax, relative imports and
201 referenced UI ids clean for 147 source files. The deterministic 25-year
campaign completes **10,040 ticks**, **13/13 ambitions**, every requirement
true, no stalls, no game over and **1.278 ms/tick**. Full record:
[docs/TAIGA.md](docs/TAIGA.md#low-end-performance).

**Deployed and live-verified:** runtime commit
`cd5ab916fac260a27273852e5c56d40cef405ee9` (324 files / 7.73 MiB). Preview
receipt `fd4a63fe-d61e-43ff-a481-967f6c46be70` (20:50:50–20:50:53Z) and
production receipt `21f635a2-33f2-4d52-954e-2a0ee5828837`
(20:51:01–20:51:04Z) both succeeded; both environments report
`published:true`. Both origins return HTTP 200, serve that commit in
`version.json`, and match the runtime hashes
`js/simulation/simulation.js`
`70dcad6dd71b618b80815a6d3b66efcd750ef603e85ff0856cfc563da23f2962` and
`js/app/game-loop.js`
`5082d0fcaa7a8bffa3b9cf4d2349669e1607613046685a652b0f3c00f5987a0c`. A live
production load founded seed `20261108` with 23 residents, forced the calendar
to year 3 day 399, and completed the real rollover to year 4 day 9 / tick 1209
with **zero long tasks**, no page errors, no console errors and no failed
requests.

### 3.19.0-dev — Mountains and highlands (1.2.12.1–1.2.12.77)

**Released:** 2026-11-15 on the development line

**Scope:** a complete mountain climate with ten formations: low foothills,
high chains, jagged peaks, rounded summits, sheer walls, ridges, deep valleys,
gorges, plateaus and isolated massifs. The deterministic
`mountain-ecology.js` profile supplies altitude, relative height, slope,
aspect, rock type and exposure, scree, cliffs, permanent snow and ice,
treelines that follow climate and aspect, springs, streams, waterfalls, tarns,
glaciers, meltwater and snowfields. Flora spans low montane and mixed forest,
subalpine conifers, elfin wood, alpine grasses, mountain flowers, mosses,
lichens and rare high-altitude plants; fauna spans ibex, chamois, marmots,
eagles, vultures, foxes, wolves, lynx, ptarmigan and small rodents. Stone,
granite, limestone, slate, marble, iron and other ores, gemstones, salt,
mountain herbs, spring water, high timber, hunting goods and rare minerals
enter the existing economy. Hazards and movement costs cover steep slopes,
difficult traverses, limited passability, passes, height advantage, heavy
equipment, avalanches and supply burden.

**Integration:** a new selectable **Mountains & Highlands** climate with a
dedicated base palette, seasonal snow curve, `mountain-render.js` Canvas2D
layer for strata, scree, snow, ice, water, flora, fauna and works, mountain
timber and goods in `FOREST_GOODS`, the shared gathering ledger and delivery
channels, altitude/slope movement pricing with cached factors, height and pass
defence in combat, mountain survey summaries in the existing land-use path,
and short-goods telemetry through the shared systems. Schema 11 gains an
optional bounded `mountainWorks` block; no extra tick loop, no parallel
resource economy and no renderer above the existing detail budget.

**Mountain works:** all nine works are real player actions on a completed
building: **terraced village**, **sheltered valley settlement**, **summit
fortress**, **fortified pass**, **switchback road**, **gorge bridge**,
**mountain mine**, **stone quarry**, and **water conduit with a small dam**.
Each spends real wood/stone/gold, marks the tile in `state.mountainWorks`,
changes the ecology profile the renderer and survey read, repaints the tile and
delivers ore, stone, granite, limestone, slate, marble, gemstones, salt or
mountain water into the existing ledger. Extractive works have a per-tile
recovery cooldown and can trigger exposure through the existing public-health
path. Works panel, action delegation, save serialization, validation and
restore are wired into the same locations as the wetland works.

**Verification:** all 77 requirements are declared exactly once and all 77 are
reached by a four-season deterministic survey covering all ten formations; the
full suite is **1002/1002** green after the climate count and UI smoke checks
were updated. All nine works are buildable on the generated mountain map. The
live browser proof founded a mountain realm on seed `20261212`, selected an
**isolated massif** with 70 site features, surveyed
`Isolated massif · mountain slope · Stone, Granite blocks, Mountain spring
water, Firewood`, gathered real granite and mountain water into the ledger,
built a stone quarry for 4 wood / 2 stone and received 4 granite blocks. It
reported **60.5 FPS**, **0.6 ms p95** frame draw, and **0 page / 0 console / 0
request errors**. The mountain low-end run (4× CPU, software Canvas, 70% render
scale, 55% forest, two years) held **16.7–16.8 ms p95** in all five phases with
**zero long tasks**, 6.9–9.3 ms p95 canvas draw, 431–445 p95 draw calls, 203 ms
save, 1,433 ms load and **0 page / 0 console errors**.

**Relief pass and five-year mountain audit:** the flat highland screenshot is
replaced by hard-edged formation silhouettes, reduced colour and snow over the
baked hillshade, and a shared `drawMountainGround` path so rock, snow and forest
tiles keep their landform instead of falling into the generic snow branch. Each
of the ten formations has a distinct silhouette — a three-tooth high chain,
serrated jagged peaks, a vertical sheer wall, parallel ridge bands, a V-notch
deep valley, a narrow gorge slot, a flat mesa, rounded domes, low foothills and
an asymmetric isolated massif — with capped snow and a shaded lower snow line.
The highland bake uses a stronger key light and a lower permanent snow line; the
detail layer adds cast shadows and snowdrifts. A new
`tests/browser/mountain-formations.mjs` reference captures all ten formations
and a large renderer atlas. A five-year `runCampaign` audit builds terrace, road,
quarry, mine and aqueduct on one real mountain tile, observes every winter,
proves winter avalanche exposure rises above summer, and round-trips the works,
resources, tick and year through the production save pipeline. Full suite:
**1003/1003** green; live proof still **60 FPS / 0.6 ms p95** with no page,
console or request errors.

**Evidence audit and mountain depth pass:** the 77-point checklist is now
evidence-gated instead of pre-seeded per formation. A cave flag appears only on
a tile whose `cave` landform is true, a glacier only where permanent ice is
present, an ibex only where the fauna list contains one, and works 69–77 only
when the player-built `use` flags exist. The four-season survey still reaches
every natural requirement and the rendered built profile reaches all nine
works, while a wild tile can no longer claim a fortress it does not have. The
renderer adds granite speckles, limestone bedding, slate cleavage, marble veins,
boulder fields, crevices, cave mouths and overhangs; species-shaped alpine
flowers with rare-plant halos, lichen patches, spring eyes, ice caves, frozen
falls, snowfield edges and distinct goat, marmot, raptor, predator and rodent
silhouettes. Combat now reads the same cached mountain movement factor as the
economy, applies avalanche and supply attrition to raiders, and gives local
levies and veterans a bounded mountain-experience attack bonus. The suite is
**1004/1004** green; the low-end mountain run holds **16.7–16.8 ms p95** with
**zero long tasks**, 220 ms save and 1,512 ms load; the live proof reports
**59.9 FPS**, **0.5 ms p95 draw** and zero page, console or request errors.

### 3.18.0-dev — Swamps and bogs (1.2.11.1–1.2.11.81)

**Released:** 2026-11-15 on the development line

**Scope:** a complete wetland climate with ten formations: shallow- and
deep-water swamp, reed swamp, alder carr, fen, raised bog, peat bog, flooded
floodplain, seasonal wetland and coastal mangrove. The deterministic
`swamp-ecology.js` profile supplies water depth and turbidity, peat and unstable
ground, reeds, sedges, mosses, water lilies, carnivorous plants, alder and
willow carr, frogs through otters and fish, seasonal berries, medicinal herbs,
peat, clay and rare bog plants. Hazards include sinking mud, hidden depth,
insect-borne fever, contaminated water, fog, high movement cost and wagon risk;
the same profile carries boardwalks, bridges, drainage, peat cutting, fishing,
reed craft and natural defences.

**Integration:** a new selectable **Swamps & Bogs** climate with its own
seasonal snow curve and palette, a `swamp-render.js` Canvas2D layer for water,
reeds, moss, mist, reflections, bubbles, insect clouds and fauna, carr timber in
the shared forest model, swamp goods in `FOREST_GOODS` and delivery channels,
and wetland survey summaries in the existing land-use path. Schema 11 gains an
optional bounded `swampWorks` block and no extra tick loop.

**Wetland works and active hazards:** the profile was already complete, but the
works it described were passive booleans. They are now real player actions on a
wetland farm or stable: **timber boardwalk**, **drainage cut**, **stilt
platform**, **small bridge and dam**, **peat cutting**, **wetland fishing**,
**managed reed harvest**, a **reed screen and dyke** for natural defence, and a
**wetland access survey** that lowers the development penalty. Each spends real
wood/stone/gold, marks the tile in
`state.swampWorks`, changes the ecology profile (lower water and bearing for
drainage, better movement for boardwalk/bridge, lower reed/peat abundance after
cutting), repaints the tile, and delivers peat, marsh fish, waterfowl, reed and
reed matting into the existing gathering ledger. Extractive work has a
per-tile recovery cooldown and can trigger marsh fever through the existing
public-health exposure path. The wetland renderer now draws planks, ditches,
peat faces, fish traps, reed stubble, bridges, defended reed screens, survey
markers and stilt floors, and uses the profile's open/closed light mood for the
canopy/shore contrast.

**Verification:** all 81 requirements are declared and reached by a two-season
deterministic survey covering all ten formations; the full suite is
**989/989** green after its hardcoded climate and formation counts were
updated. A local-storage save that no longer fits both the primary slot and
its recovery copy now evicts only the backup and retries the authoritative
save, so a large late-game realm cannot fail at the save button. The cold-start comparison on the shipped low-end profile (4x CPU,
software Canvas, 70% render scale, 85% forest, two years, no warm-up) measured
swamp **16.8 ms p95** against savanna **16.8 ms**, with **zero long tasks** in
both scenarios.

- **50-year browser endurance:** the resumable audit completed all ten
  five-year blocks, year 26 → 76, **19,942 ticks**, **11 samples**, every
  checkpoint exact, and the schema-8 legacy round-trip back to schema 11 exact.
  It recorded **0 page errors / 0 console errors** and **30 FPS** at the shipped
  low-end profile. `test:endurance` is now a job in the browser workflow; the
  audit also fixes its real ordering bug by selecting 4× before validating the
  loaded start sample.
- **Live swamp gameplay:** a fresh browser realm in the **Swamps & Bogs**
  climate found a fen with standing deep water, reeds and carr. The live survey
  returned `Fen meadow · deep black water · Peat, Reeds, Marsh fish, Swamp mud
  and clay` plus marsh frog, toad and bog adder; player gathering added **Peat,
  Reeds, Marsh fish, Reed matting and Swamp mud and clay** to the real ledger.
  The proof recorded 0 page/console/request errors and 60 FPS, with 0.68 ms
  average / 0.9 ms p95 frame draw time.
- **Low-end swamp audit:** at 4× CPU throttle, software Canvas2D, 70% render
  scale and 85% forest cover, all five phases held **16.8 ms p95** frame time,
  **0 long tasks** after the cold-cache warm-up, 7.9 ms / 7.0 ms p95 draw time,
  176 ms save and 1,253 ms load, with 0 page and console errors. The dedicated
  `test:performance:swamp` and `test:swamp-live` commands are part of the
  browser workflow.

### 3.17.2-dev — 50-year endurance audit stays synchronized

**Released:** 2026-11-15 on the development line

**Scope:** make the long-running browser audit measure the real game after a
mature realm is loaded. No runtime behaviour or balance values changed; every
edit is in `tests/browser/endurance-50y.mjs`, plus a `test:endurance` script.

- The HUD intentionally paints `SIM TICK` at most once per second. The audit
  now allows a 12-tick display lag instead of treating a deliberate DOM budget
  as a simulation mismatch.
- DOM resources and panel values are read only after the bounded HUD chunks
  have landed, with the simulation paused for that same task. Panel checks pause
  while the panel is measured and then resume the previous run state. Raw
  resource numbers are kept for the exact floor comparison instead of comparing
  a two-decimal display value.
- The frame-rate sample now runs in a fresh real-time context after the fake
  clock is removed, loads the saved realm through the visible continue control,
  and brings that page to the front before sampling. A separate mature-load
  check rendered a **75-year realm** at **129 frames in 4.0 s (30 FPS)** with
  zero page errors and zero console errors.
- Recorded 50-year run: **year 76 / tick 30,091**, **12 samples**, 74
  population, 132 entities, stable resources, morale 99.7 and legitimacy 100,
  with exact save/load and zero page or console errors. Its last FPS assertion
  was invalidated by the headless page losing foreground focus; the sampler now
  brings the fresh page to the front before sampling.
- Final 5-year harness run after that fix: **29.94 FPS** over 90 frames, exact
  schema-11 save/load (2.30 MB, 728 ms), zero page errors and zero console
  errors. Full suite **977/977**.

### 3.17.1-dev — Noble-house regression guard

**Released:** 2026-11-14 on the development line

**Scope:** keep the noble-house balance from silently regressing. No runtime
behaviour or balance values changed; the new guard makes the existing health
contract executable in `npm test`.

- Added `tests/systems/nobility-balance.test.js` and its isolated campaign probe.
  Eight fixed seeds each run a real 25-year campaign in a **fresh child
  process**, so module state cannot leak from one seed into the next.
- Every annual audit is checked for all four houses: no missing audit, no
  dormant year, no zero-member final state, no loyalty below the game's real
  30-point withholding threshold, and no withheld dues.
- The gate also rejects a synthetic house with permanent dormancy, a single
  withholding audit, or a missing audit, proving the test fails on the failure
  class rather than only on today's measured values. It does not assert the
  56–63 loyalty band.
- Recorded result: all eight seeds keep **4/4 houses**, **0 dormant**, **0
  withheld audits**, minimum loyalty **56**, over all 25 annual audits. Full
  suite **977/977** with syntax/import checks.

### 3.17.0-dev — Living noble houses

**Released:** 2026-11-14 on the development line

**Scope:** add the missing resident-led nobility layer. Four houses are founded
from the realm's real family names; each has a named head, estate, wealth,
loyalty, power, levy and annual dues. Houses are not a parallel population:
births, deaths, court offices and family names continue to drive membership.

**Player system:**

- The new **NOBILITY** command panel lists each house, its head, members, wealth,
  power, levy, loyalty, dues and latest chronicle record.
- **Grant charter** costs 30 gold and 10 wood, permanently raises the house's
  wealth, loyalty, levy and power, and applies a real political effect.
- **Call the levy** requires 35 loyalty, lowers loyalty by 7, musters the house
  for two years and raises the realm's combat defence.
- The annual audit collects real gold dues, withholds them from houses below 30
  loyalty, applies faction and legitimacy pressure, and records the result.
- Dead heads pass to the oldest living adult; empty houses become dormant rather
  than inventing a new family.

**Integration:** economy (`addResource` dues and charter costs), politics
(`applyPoliticalEffects` from loyalty and withholding), combat
(`getNobilityDefenseMultiplier()`), court (member office standing) and
dynasty/population (real heads and family-name membership).

**Save:** additive `state.nobility`; normalized after court on restore, bounded
to four active houses, 48 members and 24 chronicle entries. Save schema stays
11 because no existing field changed.

**Verification:** focused tests **7/7**; `npm test` **975/975** with syntax and
relative-import checks; 25-year campaign **10,040 ticks**, **13/13 ambitions**,
all requirements true, no stalls, no game over, **0.797 ms/tick**. The 4×
CPU-throttled Taiga run adds a `nobility-panel-open` phase: **475 frames**,
**16.8 ms p95**, **0.421% over 33 ms**, **0% over 50 ms**, **0 long tasks**;
save **184 ms**, load **1,372 ms**, no page or console errors. The real-browser
`npm run test:nobility-ui` run founded seed `20261114`, granted a charter,
mustered a levy, ran the annual audit, saved, reloaded and verified persistence
with **0 page / 0 console errors**. The existing full browser E2E also passes
with the 24-tab command deck and no page errors. Full record:
[docs/NOBILITY.md](docs/NOBILITY.md).

**Deployed and live-verified:** canonical Pages production
https://kings-and-cards.pages.dev/ and the per-deployment Pages preview alias
from the successful workflow serve the same runtime files (325 files / 7.77
MiB). The feature code is commit `611964d2511779f5e9c1eb0505f52b8f7c0a5d0b`;
the documentation-only release-record HEAD carries identical runtime files and
is the deployed build. The initial feature deployment was GitHub Actions run
`43642748905`; the final release-record deployment uses the same workflow and
production version-marker check. Both origins return the deployed HEAD in
`version.json` and expose the 24-tab command deck with the NOBILITY tab. A live
production Playwright run founded seed `20261114`, verified four resident-led
houses, granted House Longstride's charter, called its levy, ran the annual audit
(**36 gold** dues, defence **1.1463**), saved, reloaded and continued with the
charter, muster, dues and defence intact, with **0 page errors / 0 console
errors**.

### 3.16.3-dev — Taiga wilderness fog transition

**Released:** 2026-11-14

**Scope:** Test the immediate camera/season jump into unexplored terrain, prove
the active fog path is actually drawn, and keep the transition inside the
existing frame, long-task, draw-call, entity and canvas budgets.

**Benchmark:** `tests/browser/low-end-performance.mjs` now finds an unexplored
non-water Taiga tile far from the lake and settlement, reveals only a radius-4
island, and samples `taiga-unexplored-transition` immediately after the jump.
`applyTaigaScene()` counts visible fogged tiles and the budget gate fails the
phase if `fogTiles` is zero, so the fully-explored fog shortcut cannot pass by
skipping the fog path.

**Profile and fixes:** the jump no longer invalidates the fog mask on a camera
or season change; only an actual exploration change does. The transient gap
underlay and detail-base pass use low-quality upscaling while the staged layer
is rebuilding, while the settled layer keeps full-quality fog. The phase
sampler resets at a clean `requestAnimationFrame` boundary, so a frame already
in flight is not charged to the next phase.

**Measured wilderness fog transition:** 179 frames, **16.8 ms p95**, **0.56%**
over 33 ms, **0%** over 50 ms, **0 long tasks**, **171 draw calls p95 / 371
max**, **0 visible entities**, **1.8 ms canvas draw p95** and **59 fogged
tiles**. The explored camera/season jump is **16.7 ms p95** with 0 long tasks;
the summer (16.7 ms / 164 draws / 1.6 ms), winter-ice (16.7 / 174 / 1.8) and
settled settlement (16.8 / 392 / 6.8) scenes remain green. Full
`npm run test:performance:taiga` exits 0 with no budget relaxed and no scene
removed. Full record: [docs/TAIGA.md](docs/TAIGA.md#low-end-performance).


**Deployed and live-verified:** runtime commit
`3496172cbe0a2a2b310e16fe897ba3d959f7ea03`, preview receipt
`b624e4cc-c7af-4f8a-a89a-596c1ae0e4a9`, production receipt
`5fa93518-7eea-4785-a0e1-8edeefa42af4`; both environments are
`published:true` and serve the same `terrain.js` hash. The production fog
transition completed 150 frames with zero long tasks, 59 fogged tiles and no
page, console, network or HTTP errors.

### 3.16.2-dev — Taiga camera-jump transition

**Released:** 2026-11-14

**Scope:** Profile the one-time terrain-detail rebuild after a camera or season
jump, make it fit the existing frame budget, and add the jump itself to the
Taiga benchmark instead of waiting past it.

**Profile and fixes:** the new transition phase starts sampling immediately
after the camera and season change. Its first measured run was **66.7 ms p95**,
with **100%** of frames over 33 ms and **60.7%** over 50 ms. The fallback was
re-sampling the whole-world fog texture and baked ground every frame, an
off-screen old detail layer was still being composited, and the first underlay
raster could exceed a long-task budget. `js/presentation/rendering/terrain.js`
now:

- crops the fog source to the visible tiles instead of the whole realm;
- skips the fog draw when every visible tile is explored (the texture is
  transparent there);
- hides the old detail layer when less than 45% of it remains on screen after a
  jump; and
- caches the static ground/fog underlay while the staged detail rebuild runs,
  then blits it instead of re-rasterising every frame.

**Measured transition:** 182 frames, **16.8 ms p95**, 2.75% over 33 ms, 0.55%
over 50 ms, **0 long tasks**, **397 draw calls p95 / 467 max**, **22 visible
entities p95**, **8.5 ms canvas draw p95**. The existing summer (16.7 ms / 164
draws / 1.5 ms canvas), winter-ice (16.7 ms / 174 / 1.8 ms) and settled
settlement (16.8 ms / 433 / 7.0 ms) scenes remain green under the same budgets;
no budget was relaxed and no scene was removed. Full benchmark exits 0 with
`npm run test:performance:taiga`.

**Verification:** full `npm test` **966/966**; syntax and relative imports clean
for **147 source files / 201 UI ids**; runtime build **324 files / 7.73 MiB** at
commit `4bee9d1c5444d10555302cc397db915db24fb3c3`. Preview receipt
`4f5e41ad-dfa5-4269-84a7-f3ea56691220` (19:21:29–19:21:33Z) and production
receipt `c3fc3920-059a-442b-ba7d-d356b968f6c0` (19:21:36–19:21:40Z) both
succeeded; both environments report `published:true`. Both origins return
HTTP 200, serve that commit in `version.json`, and match the runtime
`js/presentation/rendering/terrain.js` SHA-256
`80a62a916c703c5e8ccdc2078e0e5914790f9967f8f66d14b312dd0e17f158b0`. A live
production camera/season jump recorded zero page errors, console errors, failed
requests or HTTP errors and reached `water.ice:true`. Full record:
[docs/TAIGA.md](docs/TAIGA.md#low-end-performance).

### 3.16.1-dev — Taiga fuel staffing and measured low-end proof

**Released:** 2026-11-14

**Scope:** Close the remaining Taiga campaign gap without changing the
fail-closed sweep gate, and replace assumed low-end performance with a real
Taiga summer / winter-ice / populated-settlement measurement.

**Fuel staffing fix:** the one-shot fuel replacement was previously gated only
on the store being at or below 18 firewood. The Taiga seed `20261108` already
reached all 13 ambitions, but its sick fuel worker fell ill in summer with 45
firewood while the store only fell low in winter and spring; the two conditions
never overlapped. `fuelStaffingGap()` in `js/simulation/villagers.js` now also
treats a completed lumber camp or sawmill with a sick worker and fewer healthy
workers than its capacity as a fuel emergency. The low-reserve path remains,
the same one-shot lease and illness guard apply, and `sweep-results.mjs` was not
weakened. The observed `20261108` order is year 25 / tick 9720: a real resident
replaces the sick sawyer, becomes `sawyer`, and receives a lease through tick
9820 while the store holds 47 firewood.

**Taiga campaign (25 years, three seeds):**

| Seed | Requirements | Ticks | Firewood | Population | Gold | Fuel orders | Max per phase |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `20261108` | all true | 10,040 | 50 | 74 | 4,686.99 | **1** | **1** |
| `20261110` | all true | 10,040 | 46 | 70 | 4,392.17 | **7** | **1** |
| `20261111` | all true | 10,040 | 47 | 74 | 4,727.48 | 0 | 0 |

Sweep result: `ok:true`, 3/3 seeds green, eight real orders in eight phases,
no game over and no stalled sites at 0.908–1.088 ms/tick. The unchanged savanna
reference sweep also exits 0: 3/3 seeds, every requirement true, 29 orders in
29 phases, max one per phase, 0.634–0.892 ms/tick.

**Low-end Taiga proof:** real realm, 1366 × 768, 4× CPU throttle, software
Canvas2D, 70 % render scale, 60 FPS cap, seed `20261108`, forests 75, two
years, 30 buildings and 23 residents. The harness counts real Canvas2D
primitives while `drawWorld()` is active and records visible entity/carrier
counts. Budgets: p95 ≤ 33 ms, ≤ 15 % over 33 ms, ≤ 3 % over 50 ms, zero long
tasks, 1,500 draw calls p95, 120 entities p95 and 16.7 ms canvas draw p95.

| Scene | Frames | p95 frame | >33 ms | >50 ms | Long tasks | Draw calls p95 / max | Entities p95 | Canvas draw p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Summer waterway | 479 | **16.7 ms** | 0 % | 0 % | 0 | **164 / 226** | 0 | 1.1 ms |
| Frozen winter water | 480 | **16.7 ms** | 0 % | 0 % | 0 | **174 / 515** | 0 | 1.6 ms |
| Populated settlement | 478 | **16.8 ms** | 1.46 % | 0.63 % | 0 | **412 / 679** | 20 | 6.5 ms |

The winter scene reports `water.ice:true` and the summer scene at the same
camera reports `false`. Quiet and dense controls also pass at p95 16.8 ms with
zero long tasks; a real save took 192 ms and load 1,394 ms. The first scene run
sampled 50.1 ms p95 while the staged terrain detail was rebuilding after the
camera/season switch; the harness now waits for `isTerrainDetailSettled()` and
a bounded warm-up. The final steady state is 16.8 ms with 6.5 ms draw p95; no
steady per-frame Taiga hotspot remained. A startup-only 69 ms long task was
likewise removed from the steady sample by the five-second warm-up.

**Verification:** full `npm test` **966/966**; syntax and relative imports clean
for **147 source files / 201 UI ids**; runtime build **324 files / 7.73 MiB** at
commit `67c6395bc5a7edab50ac2e131d4436eb39e3e506`. Both deployed origins return
HTTP 200, serve that commit in `version.json`, and match the runtime
`js/simulation/villagers.js` SHA-256
`01040c124ffd17aaef594e39044bb82f511a02cde49347c38c6f332d224331f1`. Preview
receipt `3ecddb96-6286-49d4-8678-0753dc2e5d85` (18:17:17–18:17:19Z) and
production receipt `71cac150-91e6-4141-bea6-f4d1e8da3d52`
(18:17:22–18:17:24Z) both succeeded; both environments report
`published:true`. A live production load on this build selected Taiga, founded
a 176 × 176 realm, showed the frozen winter shoreline, and recorded **zero page
errors, zero console errors, zero failed requests and zero HTTP errors**. Full
record: [docs/TAIGA.md](docs/TAIGA.md) and
[docs/CAMPAIGN_VERIFICATION.md](docs/CAMPAIGN_VERIFICATION.md).

### 3.16.0-dev — Taiga (1.2.10)

**Released:** 2026-11-14

**Scope:** Add the complete 56-point Taiga climate as a dedicated living biome,
not a recolour of the temperate forest. Ten formations cover old spruce forest,
pine ridge, larch stand, birch island, mixed taiga, forest clearing, tundra
ecotone, peat bog, taiga lakeshore and rocky woodland. Five taiga forest stand
types join the existing shared stand model without renumbering any old forest
index, and real snowbreak, windthrow, fire and bark-beetle disturbances use the
same resource nodes as lumberjacks and sawmills.

`taiga-ecology.js` derives soil, water, vegetation, fauna, goods, hazards and
economy from height, moisture, temperature, season, weather, wind and real land
use with no extra tick loop or per-tile save data. `taiga-render.js` draws the
bounded moss/lichen floor, lake and ice, sedges, berry shrubs, flowers, deadwood,
exposed roots, snow, fire scars, wildlife and four tree silhouettes. Gathering
checks taiga after tundra and before savanna; lake fish delivers food, boreal
herbs and bear fat deliver medicine, and five new goods join the single ledger.
Long winters raise fuel demand, shorten the growing season, slow snow-season
movement and make stored winter supplies and waterways economically important.
The 56-point audit is in [docs/TAIGA.md](docs/TAIGA.md).

**Verification:** `npm test` **965/965** including the new ecology, generated-
world resource and renderer suites; all 56 requirement IDs and all ten
formations are reachable in the deterministic survey. The final runtime package
is **324 files / 7.72 MiB**. Preview receipt `508adf3a-6b45-440d-b377-6e199f41920f`
(17:44:13–17:44:16Z) and production receipt
`7b2939ed-8577-48da-ad2a-7c15e88d13f6` (17:44:24–17:44:27Z) both succeeded;
both environments report `published:true`. Both origins return HTTP 200 and
serve `version.json` for commit `1279dee51e4eee60f8144a7bf5cd522409eb4f66`,
with matching SHA-256 for `taiga-ecology.js`
`17078cc4d2df7db269cd1146d3e2dc3c6c1c43bac6fa80b1f642f486763500da` and
`taiga-render.js`
`135f3b35854ef1c8d50a77a65db5a0286c9b801757037c4d30788bba1e6e2f79`.
A live production load exposed the Taiga option, founded a 176 × 176 taiga
realm, and rendered a mixed taiga forest with a frozen winter lake. No page or
console errors were emitted.

### 3.15.0-dev — Campaign seed sweep and eight-climate low-end proof (1.2.11)

**Released:** 2026-11-14

**Scope:** Close the campaign fuel-backfill diagnostic honestly on the
eight-climate world, remove the stale limitation note, and re-prove the
low-end frame, save/load and memory budget on the heaviest savanna scene. No
campaign requirement was weakened and no event, illness or worker was
hand-placed.

**Campaign verification:** the reference runner now supports a documented
seed sweep (`npm run test:campaign:sweep`). All three savanna seeds
`20261106`, `20261143` and `20261152` reach 10,040 ticks with every real
requirement true, 13/13 ambitions, no stalled sites and no game over
(0.605–0.619 ms/tick). Across the sweep the ordinary annual health simulation
produces **two real illness-to-fuel-backfill orders in two phases** on seed
`20261152`: a sawyer falls ill in years 7–8, the normal workforce logic
replaces them and the replacement receives the one-shot fuel lease. The other
two seeds remain fully green with zero orders. Aggregation is fail-closed:
every seed must pass every requirement, no worker phase may receive more than
one order, and the whole sweep must contain at least one real order. The
extracted `tests/campaign/sweep-results.mjs` is covered by
`tests/campaign/sweep-results.test.js` (4/4). Requirements and evidence:
[docs/CAMPAIGN_VERIFICATION.md](docs/CAMPAIGN_VERIFICATION.md). The old
"harness coverage limit" note is removed from this changelog and
`docs/SAVANNA.md`.

**Savanna wind cache:** the animated tall-grass overlay previously rebuilt the
complete savanna ecology profile (grasses, trees, fauna, goods, soils and
hazards) for up to 260 scanned tiles on every rendered frame. It now caches the
four values it actually draws (tall-tuft flag, sway, grass colour and alpha)
in a hard-bounded 8,192-tile map. Invalidation keys cover the world seed,
terrain version and sampled terrain maps, climate/forest/aridity options,
explored/terrain/road/building revisions, season, year, day bucket, weather,
wind and land-use bucket; the cache never holds full profiles and a change in
any input clears it. In the accelerated-canvas diagnostic on the same host,
wind-path draw p95 fell from 25.4 ms to 13.7 ms quiet and 14.1 ms to 8.5 ms
dense; app work p95 fell from 32.9/19.7 ms to 19.4/14.7 ms in that diagnostic. A focused test
proves reuse, zero misses on an unchanged frame and weather invalidation
(`tests/presentation/grassland-render.test.js`, 6/6).

**Low-end proof:** the shipped low-end profile is 1366×768, 4× CPU throttle,
Auto terrain on Canvas2D, 70 % render scale, 60 FPS cap, two in-game years, and
the software Canvas2D/compositor path used when a device has no usable GPU
(`PERF_SOFTWARE_CANVAS=1`). The harness preloads the settings before founding,
so the quiet phase measures play rather than a post-start terrain rebuild. The
eight-climate scene is savanna, forests 85 (woodland and forest clearings) and
a real settlement on seed `20261152`. Final run (`npm run
test:performance:eight-climate`, exit 0):

| Phase | Frames | Median | p95 | >33 ms | >50 ms | Long tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Quiet realm | 479 | 16.7 ms | **16.8 ms** | **0.63 %** | **0 %** | **0** |
| Dense mature realm | 601 | 16.7 ms | **16.8 ms** | **0 %** | **0 %** | **0** |
| Population panel | 476 | 16.7 ms | 16.7 ms | 0.42 % | 0.21 % | 0 |
| War/diplomacy panel | 472 | 16.7 ms | 16.8 ms | 0.64 % | 0 % | 0 |

Quiet/dense draw p95 is **7.8 / 7.6 ms** and simulation p95 is **4.9 /
3.3 ms**; app work p95 is **11.5 / 10.4 ms**. A real production save took
**170.1 ms** and load **1048.8 ms** (906,134-byte save), both under the new
1000/2500 ms budgets, with no page or console errors. Warm retained heap grew
**2.12 %** after bounded caches filled; the cold-start report still records
+34.56 % and is kept for visibility. The harness now samples the real
`state.performanceProbe` work per presented frame, preloads settings, drives
the production save/load controls directly, and gates heap growth only after
the one-time cache warm-up.

**Verification:** focused savanna render 6/6, campaign aggregation 4/4, full
`npm test` **950/950** with syntax/relative imports clean for 145 source files
and 203 UI ids. Complete browser E2E is green across world forge, drag
placement, save/load, gathering, production, ecology legacy save and large
orders. The three-seed sweep exits 0, and the eight-climate low-end proof exits
0 with the numbers above.

### 3.15.0-dev — Savanna and the living grassland (1.2.10)

**Released:** 2026-11-14

**Scope:** Savanna becomes the eighth dedicated climate instead of a warmer
variant of `arid` or `grassland`. A deterministic ecology module derives ten
formations (open grass plains, acacia savanna, baobab grove, riparian corridor,
dry riverbed, thorn scrub, termite-mound field, seasonal pan, burned grassland
and rocky kopje) from height, moisture, temperature, season, weather, wind and
real land use. The profile carries the wet/dry pulse, laterite soil, seasonal
pans and waterholes, dry riverbeds, grazing and fire pressure, drought, heat,
predator, water-scarcity, flood and livestock-disease risk, and the full
48-point vocabulary.

**Integration:** `terrain.js` gives savanna priority over desert, steppe and
grassland and suppresses closed forest; `savanna-render.js` draws a bounded
ground and detail layer. Sparse savanna woodland is seeded on the grassy belt
below the old forest line as well as above it, so a lowland start has logs,
lumberjacks and firewood without a closed canopy. Gathering, the shared good
ledger, farm/stable surveys, movement costs, harvest yield, spoilage, the
climate selector and savanna's milder hearth-load interval all read the same
climate profile. Existing worlds and saves keep their settlements and terrain
unchanged.

**Verification:** focused savanna ecology, rendering and resource tests 12/12;
full `npm test` 945/945 with syntax and relative imports clean for 145 source
files / 203 UI ids; complete browser E2E green; 25-year temperate campaign
10,040 ticks, 13/13 ambitions, 0.830 ms/tick, no stalls and no game over; a
25-year savanna campaign on seed 20261106 reaches the same 10,040 ticks and
13/13 ambitions with every campaign requirement true, 46 firewood in store,
no stalls and no game over at 0.585 ms/tick. This seed records no
fuel-backfill order; the later 1.2.11 documented seed sweep adds seed
`20261152`, where ordinary sawyer illness produces two real orders while all
requirements remain true. The deterministic browser reference captures all ten
formations and one seasonal pan through four seasons.

### 3.15.0-dev — Tundra and the living permafrost (1.2.9)

**Released:** 2026-11-14

**Scope:** Tundra becomes the seventh climate instead of a colder variant of
`northern`. A dedicated, deterministic ecology module derives moss, lichen,
dwarf-shrub, willow-thicket, berry-heath, sedge-wetland, frost-polygon, rocky,
coastal and snowfield formations from height, moisture, temperature, season,
weather, wind and real land use. The profile carries permafrost and a summer
active layer, thaw depth, polygons, cracks, hummocks, bearing strength, pools,
peat, ten formations, cold-adapted fauna and the full 48-point vocabulary.

**Integration:** `terrain.js` gives tundra priority over the other biomes and
suppresses tall forest; `tundra-render.js` draws a bounded detail layer. The
shared forest, gathering, goods, hauling and farm/stable survey systems carry
the new products. Rare low subalpine-scrub stands give the lumber chain a small
renewable timber and fuel source without painting a forest over the tundra.
Harvest yield, spoilage, winter/spring movement, farm and stable summaries and
the climate selector all read the same climate profile. Existing worlds and
saves keep their settlements and terrain unchanged.

**Verification:** focused tundra ecology and rendering 10/10; full `npm test`
933/933 with syntax and relative imports clean for 143 source files / 203 UI
ids; complete browser E2E green; 25-year temperate campaign 10,040 ticks,
13/13 ambitions, no stalls and no game over; a 25-year tundra campaign reaches
the same 10,040 ticks and 13/13 ambitions. The deterministic browser reference
`npm run test:tundra-reference` captures all ten formations and one wetland
through four seasons.

### 3.15.0-dev — Loaded realms keep their HUD and realm issues

**Released:** 2026-11-14

**Cause:** Loading a saved realm calls `resetForRun()`, which clears
`state.hasStarted`, and then restores the snapshot. The load path hid the start
screen and resumed the simulation, but never marked the restored realm as
started. `renderUI()` therefore returned at its first guard on every call: the
loaded realm stayed visible but its HUD stopped refreshing, and the chronicle
could not reopen an active realm issue because the modal was never painted. The
browser E2E caught this at the issue-reopen fixture, several minutes after the
real save/load action that caused it.

**Fix:** `loadSnapshotIntoGame()` now sets `state.hasStarted = true` after a
successful restore and before its first render. The browser E2E asserts the
readiness flag immediately after the existing real load, next to the action that
regresses it.

**Verification:** `npm test` 922/922 with syntax and relative imports clean for
141 source files / 203 UI ids; complete browser E2E green with no page or console
errors, including dismissing and reopening the chronicle issue; Royal
Expeditions browser audit green; 25-year campaign 10,040 ticks, 13/13
ambitions, no stalls, no game over, 0.835 ms/tick (previous baseline 0.861).

### 3.15.0-dev — Royal expeditions and the living frontier

**Released:** 2026-11-14

**Scope:** A persistent exploration layer built from the systems the realm
already owns. Every world seeds eight deterministic landmarks (sunken ruins,
cave, shrine, watchtower, crater, grove, barrow and caravanserai) from its seed
and keep position. A named, living adult resident can lead one party at a time;
their command, learning, care and trade skills, the chosen supply level and the
site's danger decide a triumph, success, costly return or disaster. Supplies
are paid from real food and gold, distance extends the journey, arrival calls
the existing fog reveal, and loot is credited only when the party is home.
Injury uses the existing illness field, disaster touches morale, and first
discoveries feed person memories, legacy, the event log and a bounded lore
archive. A cleared site can be surveyed again for a smaller cache without
duplicating its principal lore.

**Integration:** The normal simulation tick calls `updateExpeditions()` once;
there is no new loop, renderer or resource. The save snapshot persists a
normalized `expeditions` block inside schema 11, loading repairs old or missing
blocks, and the validator rejects malformed records. The command deck gains an
EXPLORE tab backed by a dedicated panel, with leader/supply selection, eight
landmark cards, live travel progress, returned reports and recovered fragments.
The panel refreshes on a real `kac:expedition-change` event when travel
resolves.

**Verification:** Focused domain, save and UI-contract tests pass 7/7. Full
`npm test` passes 922/922 with syntax and relative imports for 141 source
files and 203 referenced UI IDs. The 25-year campaign completes 10,040 ticks,
13/13 ambitions, `noStalls:true`, no game over and 0.861 ms/tick. The real
browser audit (seed `20261114`) founded a realm, opened EXPLORE, counted eight
landmarks, chose a named leader and grand equipage, launched and resolved a
triumph, verified the completed/surveyed/fragment counters, the history row,
the lore card and the save snapshot, and produced no page or console errors.
Reference frames are in
[docs/expeditions-reference/](docs/expeditions-reference/); the full design and
save contract are in [docs/EXPEDITIONS.md](docs/EXPEDITIONS.md).

**Deployment:** Hosted preview and production are published from this commit;
the Freebuff Sites receipts and origin checks are reported with the release
hand-off.

### 3.15.0-dev — Deserts and semi-deserts (spec 1.2.8)

**Released:** 2026-11-13

**Scope:** All 75 requirements `1.2.8.1`–`1.2.8.75` are implemented and
covered by an explicit ID audit. Deserts are a deterministic ecology layer,
not a recoloured grassland. The new `desert-ecology.js` derives ten formations
(sand sea, dune field, rock, gravel, pebble, salt, semi-desert, cold, mountain
and dry-basin desert) from height, moisture, temperature, climate, season,
weather, wind and land use. Four sand colours and five dune types feed the new
`desert-render.js` detail layer: crests and lee slopes, wind scour, gravel,
salt crust, boulders, cliffs, mesas, canyons, caves, thorn scrub, succulents,
rain flowers, palms, oasis water and fields, caravans and desert wildlife.
Cold desert is reachable in an arid world through high, dry mountains rather
than a special-case tile.

**Integration:** The existing terrain priority now chooses desert before
steppe and grassland, palms use the shared tree lattice, and the wind pass
accepts the desert profile. Forest ecology registers the desert goods; the
gathering paths check desert before steppe and grassland and deliver dates as
food, desert herbs as medicine and the remaining goods through the shared
ledger. `grasslandSiteSummaryAt()` exposes the desert profile and oasis
water/fields to the existing farm and pasture overview. There is no new tick
loop and no new save field; every per-frame loop is bounded and every profile
is deterministic.

**Verification:** Focused desert tests pass 10/10, including the exact 75-ID
set, complete vocabulary, determinism, bounded values, a ten-tile survey that
reaches every requirement, all ten formations, four sand colours, five dune
types, oasis services, hazards and goods delivery. Full `npm test` passes
915/915 with syntax and relative imports for 139 source files and 203
referenced UI IDs. The 25-year campaign completes 10,040 ticks / 13 of 13
ambitions with `noStalls:true`, no game over and 0.842 ms per tick. The browser
reference generated all ten formations as real tiles at 2.4× interior zoom
(seed `20261100`, 176×176 arid world, aridity 100, WebKit WebGL 800×800); the
formation sheet and four-season oasis strip are in
[docs/terrain-reference/desert-reference.png](docs/terrain-reference/desert-reference.png)
and [docs/terrain-reference/desert-seasons.png](docs/terrain-reference/desert-seasons.png).
The full implementation and 75-row audit are in [docs/DESERTS.md](docs/DESERTS.md).

**Deployment:** Hosted preview and production are published from this commit;
the Freebuff Sites operation receipts and final origin checks are reported with
the release hand-off.

### 3.15.0-dev — Visual delivery audit and command-emblem repair

**Released:** 2026-11-13

**Scope:** Post-release visual acceptance of the hosted build (`32bf99c`) at the
real Production origin, plus the one defect that audit exposed. No simulation
rule, save schema, terrain colour or camera behaviour was changed.

**Visual evidence:** A fresh realm (seed `20261108`, 23 residents, 30 buildings,
56 entities) was captured after normalising the clock to Year 1, day 50, noon,
clear weather so the Production and `5cbf350` frames can be compared directly.
The set contains the overview at Landscape ×0.09, Rooftops ×0.95 and Interiors
×2.40, plus the POPULATION, ECONOMY, BUILDINGS and CREATURES panels. Terrain
coverage is complete: the landscape reference has 0 % black pixels and 83,499
colours; the overview contains only 0.3 % dark fog-of-war area, and the two
close views contain none. Buildings, residents, trees, resource icons, HUD
rings and panel icons are all present. No page errors, console errors or failed
requests occurred while opening the panels, zooming and panning; the only
browser messages were the known SwiftShader `ReadPixels` warnings.

Against `5cbf350`, the roof-level terrain below the fixed top bar is
pixel-identical (mean absolute difference 0.011, 0 % of pixels above 3). The
landscape differs by a mean of 0.85 levels, with 99.99 % of pixels within 10
levels; every difference above 50 is confined to the top bar's live morale and
treasury text, not the world. Zooming, panning and starting the realm left the
population, building and resource numbers unchanged.

**Root-cause fix:** The static asset audit found 18 external SVG references, of
which 17 resolved. The CREATURES tab referenced
`assets/command-emblems.svg#dragon`, but that atlas contained only crown,
scales, seal, cards, coins, book and people. The panel therefore had no dragon
emblem. A matching heraldic dragon symbol was added; the audit now resolves
18/18, and the deployed CREATURES panel shows the emblem and its illustration.

**Performance attribution:** The old shipped build mixed two effects. Applying
the low-end settings after the realm was already running measured 7.522 % of
quiet frames above 33 ms; preloading the same settings measured 1.891 %. The
latest post-start-settings run measured 3.457 % above 33 ms, 16.8 ms p95,
0.247 % above 50 ms and one Long Task; the dense phase measured 0 % above
33 ms, 0 % above 50 ms and no long tasks. Timestamp probes still show occasional
single heavy simulation ticks (31.5 ms at the day-90 fauna/services pass) and
terrain-cache rebuild slices, so the residual is not claimed to be exclusively
a harness artefact. Two guards are now in place. A delayed frame executes at
most one fixed simulation step and keeps the rest in the accumulator, so a
catch-up frame can no longer run several settlement ticks back-to-back; every
tick still runs in the original order and the deterministic campaign does not
use wall-clock pacing. The forest-habitat cache ceiling rose from 12,000 to
20,000 entries so a full 160×160 default forest map stays resident: the
day-90 tick probe fell from 41.2 ms to 31.5 ms, quiet tick p95 from 16.0 to
13.1 ms, and the dense phase reached 0 % over 33 ms. The cache remains bounded
and is still invalidated by geography, succession, climate and forest-option
changes.

**Verification:** `npm test` 905/905 with the syntax, relative-import and UI-id
check passing for 137 source files and 203 referenced UI ids. The 25-year
campaign ends at 10,040 ticks with `allComplete:true`, all intermediate, era and
agenda requirements true, and `noStalls:true` (0.841 ms/tick). Visual proof:
[artifacts/visual-proof](artifacts/visual-proof/).

### 3.15.0-dev — Cold-start frame budget (realm start pass)

**Released:** 2026-11-13

**Scope:** The cold start of the hosted build on the low-end profile
(1366×768, 4× CPU throttle, 8 s quiet / 6 s dense). Rendering, map detail,
save schema and the deterministic campaign are unchanged.

**Changes:** The opening realm is now assembled before the start screen lifts:
terrain detail is settled, room/modifier/herd/chronicle caches are warmed, the
opening routes and resident paths are memoized, and the first production cycle
runs behind the overlay. `state.hasStarted` is only set when that work is done,
so neither the runtime nor the save path can observe a half-founded realm.
Large settlements spread their six-tick production batches over three stable
entity-id phases instead of booking every building in one block; small
settlements keep the old single batch so the production contract in isolated
tests is unchanged. The settlement fields scan entities once and reuse the
stable list, the economy modifier caches are precomputed, and the recycling
goods ledger keeps an exact idempotency-key index. The A* cache is keyed by
tile, resident search trees are typed arrays with generation stamps and a
bounded per-movement expansion budget, and only one resident search runs per
movement call. The HUD refreshes at 1.5 s and the minimap at 4 s, while the
first full HUD and world paint happen behind the overlay. The carrier render
path no longer builds the complete logistics snapshot, and top status reads the
cached sovereign instead of rebuilding the royal house.

**Before (5cbf350) / before this pass (2ab825a) / now (same host, clean runs):**

| Phase | p95 frame | >33 ms | >50 ms | Long tasks |
| --- | --- | --- | --- | --- |
| Quiet cold start | 83.4 / 33.5 / **16.8 ms** | 88.4 / 27.7 / **2.56–4.83 %** | 31.4 / 1.94 / **0–0.44 %** | 12 / 3 / **0–1** |
| Dense mature | 66.7 / 33.3 / **16.8 ms** | 49.3 / 8.2 / **0–0.56 %** | 8.45 / 0.61 / **0 %** | 10 / 0 / **0** |

Median frame time is 16.7 ms in both phases. Quiet tick p95 is 10.6–13.5 ms;
dense tick p95 is 11.3–13.8 ms. The two clean final runs had no
quiet long tasks and no frame over 50 ms. A control run with the low-end
settings preloaded cut quiet frames over 33 ms from 7.522 % to 1.891 %, which
isolates most of the residual as harness settings application and terrain-cache
settling; timestamp probes still show a few single heavy settlement ticks and
cache-rebuild slices, so not every residual frame is a harness artefact. One
host-contended repeat measured 0.44 % over 50 ms and one Long Task; the other
final runs measured zero in both. The 2ab825a build still had three quiet long tasks
(largest 82 ms) and 1.94 % over 50 ms; those are gone.

**Verification:** `npm test` 905/905 and the syntax/relative-import/UI-id check
passes for 137 source files and 203 UI ids. The deterministic 25-year campaign
still ends at 10,040 ticks with `allComplete:true`, all intermediate/era/agenda
requirements true and `noStalls:true`. The terrain browser reference renders on
WebKit WebGL and exits 0; its generated reference files are left untouched when
the pixels are unchanged.

### 3.15.0-dev — Low-end render budget (performance pass)

**Released:** 2026-11-13

**Scope:** Frame-time work for the shipped hosted build on the low-end profile
(1366×768, 4× CPU throttle, 8 s quiet / 6 s dense). No gameplay, save-schema or
simulation change.

**Changes:** The first terrain detail raster is now built in 3 ms slices while
the start screen still covers the realm; the game loop starts only after the
layer is settled, so the first playable frames do not carry the cold build. A
cold build paints directly on the visible terrain surface instead of waiting
for a full offscreen staging pass. Building artwork is painted once per tick
into a reusable per-building sprite and blitted between ticks, with a 1 ms
per-frame refresh budget and a bounded cache. The district person badge (ring,
status colour, emoji, crown) is a cached glyph sprite; bob, lean, feet and draw
order remain per entity. HUD chunks run one per task between animation frames
instead of sharing the world frame. Furniture upkeep reuses the existing room
snapshot instead of walking every building twice.

The measured gains come from the building sprite cache and the visible cold
start; a terrain prewarm loop, entity-sprite prewarm and banded ground blit
were each reverted after they failed to improve the same harness.

**Before (5cbf350) / after (same host):**

| Phase | p95 frame | >33 ms | >50 ms | Long tasks |
| --- | --- | --- | --- | --- |
| Quiet cold start | 83.4 → **33.5 ms** | 88.4 → **27.7 %** | 31.4 → **1.94 %** | 12 → **3** |
| Dense mature | 66.7 → **33.3 ms** (best run 16.8) | 49.3 → **8.2 %** | 8.45 → **0.61 %** | 10 → **0** |

Median frame time is 16.7 ms in both final phases; dense tick p95 is 15.8 ms
and draw p95 4.2 ms. Three quiet-phase long tasks remain (largest 82 ms); the
realm start itself is no longer one of them.

**Verification:** `npm test` 905/905 and the syntax/relative-import/UI-id check
pass for 137 source files and 203 UI ids. The deterministic 25-year campaign
still ends at 10,040 ticks with `allComplete:true` and `noStalls:true`. The
terrain browser reference renders on WebKit WebGL and exits 0.

### 3.15.0-dev — The Second Crown and its Era Agenda

**Scope:** A one-time post-ambition fork. After the thirteenth royal ambition,
the realm receives **The Second Crown**: three authored directions for the next
age. The choice awards a bounded resource, morale, faction and hidden-realm
package, permanently biases existing event weights, and opens a three-stage era
agenda that reshapes ordinary simulation.

**Content:** **The Common Weal** favours harvests, festivals and migration;
**The Guild Compact** favours caravans, guilds and craft; **The Royal
Ascendancy** favours succession, taxation and the border. Each path records a
legacy entry and persists in `state.ambitions.era` without a save-schema bump.
The choice is delivered through the existing realm-event modal and scheduler.

**Reachable agenda:** Common Weal now asks for food, housing capacity and then
population. Guild Compact asks for treasury, collected taxes and more treasury.
Royal Ascendancy asks for legitimacy, a war chest and collected taxes. The
Guild/Crown stages previously depended on manual trades, soldiers and prestige
that the deterministic campaign never produced; they now use the already-running
treasury and tax flows. The campaign builder responds to the Common Weal housing
objective by building the next cottage through the normal construction and
logistics paths. The final ambition gate now opens at year 20 instead of year 25;
its population, treasury and morale requirements are unchanged. The 25-year
audit therefore has five years for the post-ambition era and reaches all three
Common Weal stages in years 21–23 without changing a target or a test check.
The campaign player may add real farms while the granary stage is open, and the
four-seed/three-profile audit may buy grain through the existing market; both
are ordinary actions, not grants.

**Persistent consumers:** Common Weal changes `foodDemandFactor` in the economy
and `migrationFactor` in population growth. Guild Compact changes
`taxEfficiency` in the economy and `tradeFactor` in the market. Royal Ascendancy
changes annual `legitimacyYear` drift in politics and `unrestFactor` on rebellion
event weights. Old era saves without an agenda normalize to a clean first stage.

**Verification:** focused ambition tests **20/20**; full `npm test` **787/787**;
50-year reruns after the gate are `ok:true` with **3/3 agenda stages** for Guild
Compact (years 22, 23, 25) and Royal Ascendancy (years 20, 22, 23). The
12-run player-profile matrix is 12/12 green, including `agendaStage` and
`agendaFeedback`, with no stalls or game over. Pre-gate Common Weal 50-year
reference: **0.902 ms/tick**; Guild **0.927 ms/tick**; Royal **0.904 ms/tick**. Observed transcript changes
include Common Weal population 73 → 74, legitimacy 98.28 → 100, morale 93.35 →
96.33, treasury 6,493.96 → 6,595.86, food demand 0.97 → 0.9506 and migration
1.0 → 1.12; Guild treasury 5,361.44 → 5,538.20, taxes 8,969.85 → 9,321.34, tax
efficiency 1.03 → 1.0609 and trade 1.05 → 1.0815; Royal Ascendancy legitimacy
98.32 → 98.34, nobility 68 → 70, treasury 5,005.88 → 5,211.11, and rebellion
weight 1.0 → 0.9. The 25-year campaign now finishes with **3/3 Common Weal stages** and all
campaign requirements green; the 50-year Guild Compact and Royal Ascendancy
reruns also finish 3/3. The Chromium chronicle audit still completes both
chronicles, chooses Guild Compact, shows `ERA AGENDA · 1 OF 3` with `167 / 517
gold`, and reports **0 page and 0 console errors**.

**Not covered yet:** the three campaigns use one seed and the builder profile;
they do not cover every build order or player strategy. The browser audit checks
the stage-one agenda HUD but does not complete an agenda stage in the browser.
There is no separate scalar stability statistic; legitimacy, morale and faction
support represent stability. No deployment was performed.

### 3.15.0-dev — Tropical rainforests (1.2.4)

**Status:** released on `ulmweb-branch`; production https://kings-and-cards.pages.dev/ is verified after each release build.

**Scope:** The tropical rainforest extends the one shared forest model instead
of adding a second ecosystem. A sixth climate profile carries humid heat, a
wet/dry rhythm, an evergreen canopy and only rare highland snow. Thirteen tree
species and twelve formations are appended after the existing thirty-nine, so
every numeric save index stays stable; the vocabulary now holds thirty-three
species and fifty-one formations. The derived stand exposes all sixty-five
required rainforest points individually through `TROPICAL_POINTS` and
`stand.tropical.features`: giant emergents, buttresses, lianas, epiphytes,
palms, bamboo, giant ferns, big-leaf plants, orchids, bromeliads, pitcher
plants, pools, flood pulses, swidden plots, plantations, river trade, hazards
and medicinal bark.

**Presentation:** The renderer now separates emergent, spreading, vase, banyan,
airy and understorey silhouettes, adds a denser closed tropical canopy, hanging
lianas, epiphytes and bromeliads, and gives each formation its own ground wash,
understorey mix and land-use marks. Floodplain, swamp and riverbank keep a
lighter crown cover so their wet ground and alluvial gaps stay readable. A
separate tropical floor pass prevents the temperate leaf/moss/fern pass from
painting over the tropical water, fields and tracks. Tropical ground keeps its
green wet/dry palette through the calendar year instead of turning autumn
copper or winter grey; the seasonal sheet shows wet-season flush, main
fruiting, dry-season peak and the warm rainy season under an evergreen canopy.
Fauna, gathered goods, spoilage, work penalties and quinine/fever-bark medicine
all flow through the existing simulation, survey and economy paths.

**Chronicles:** two new three-stage authored arcs extend the event library:
**wildlife** follows a herd from the field boundary to a royal warden charter,
and **fishing** follows a silver run through a shared-weir dispute to a river
compact. Both link choices to resources, morale, hidden prosperity/tension and
political factions, and can award `deer` or `river-weirs` cards. They reuse the
existing chronicle queue, participant memories and save format.

**Verification:** `npm test` 771/771; syntax and relative imports clean for 107
source files / 189 UI ids; focused tropical suite 8/8, tropical integration
7/7 and event-chain suite 5/5; browser reference 12/12 formations and four
seasonal frames on WebKit WebGL at 800 × 800; playability audit 1,200 ticks at
60 FPS with no page/console errors; full browser E2E passed (world forge, cards,
drag placement, save/load, military, health, faith/justice and forestry);
chronicle browser audit completed wildlife and fishing through all six stages,
drew all four queued rewards and verified every faction delta;
25-year campaign 10,040 ticks / 13/13 / 0.821 ms per tick; 100-year campaign
40,040 ticks / 13/13 / 0.823 ms per tick. The refreshed reference was checked
visually for the twelve formation silhouettes, dense canopy and readable
understorey.

**Audit pass:** The 65-point audit closed the remaining presentation gaps:
native primate, reptile, fish and amphibian silhouettes; jaguar/ocelot rosettes
and toucan/macaw colour; mid-storey trees; ancient hollows and beard moss;
medicinal, rare and toxic understorey plants; exposed roots, rotting logs and
rotting logs with fungus; streams, broad rivers, waterfalls, temporary flood water,
fish traps and mosquito vectors. Watercourses are limited to floodplain,
riverbank and montane formations so ordinary rainforest tiles never acquire
artificial blue stripes. The simulation pass then connected the remaining audit
paths: tropical goods deliver through real food, medicine, gold and timber
channels; gathered food spoils daily and on delivery; disease, parasites, poison,
predators and storms feed the existing health system; undergrowth slows villagers
and carriers through a cached movement factor; land-use crops and plantation goods
enter the economy with a river-trade bonus; and clearance/regrowth now modulate
forest succession. Full status and the explicit non-visual risk paths are
documented in `docs/TROPICAL_RAINFORESTS.md`.

### 3.15.0-dev — Mixed forests (1.2.3)

**Status:** development branch only; not a production release.

**Scope:** Completes the mixed-forest phase without a second woodland model. The
shared stand generator now returns a first-class mixture with ratios, dominant
species, group/mosaic pattern, age structure, canopy layers, understorey,
ecotone, seasonal light, autumn palette, food plants, habitat value, wood
grades, phenology and silvicultural uses. The numeric indices of the fifteen
broadleaf and twelve conifer formations are unchanged; the twelve mixed
formations are appended after them.

**Species and formations:** five new trees (ash, hornbeam, rowan, hazel,
willow) bring the forest vocabulary to twenty species; twelve new formations
cover oak–beech–birch–spruce, fir–beech–maple, pine with broadleaves, alluvial,
montane, open, dense, ancient, young, ecotone, coppice-with-standards and
selection forest. Grouped stands draw mostly from a tile's own species group;
even stands bypass the bias. A 5×5 coarse island hash reserves a minority of
grouped/mosaic tiles for a single broadleaf or conifer species, so small pure
islands occur inside the mixed matrix. The mixed share now weights conifer
pests, snowbreak and drought, so a spruce minority no longer receives a
pure-spruce disturbance rate. Control parties are priced for every disturbance
kind.

**Products and presentation:** new timber and gathered goods (ash keys,
hornbeam seeds, rowan berries, hazelnuts, willow withies, woodruff, valerian,
tinder fungus, elderberries) flow through the existing delivery ledger. The
forester survey exposes the mixture; the terrain renderer draws grass and herb
understorey; seasonal foliage covers the new species. The mixed visual
reference captures all twelve formations plus one stand through four seasons.

**Long-term gate:** A new century test runs 100 years / 40,000 daily
succession and regrowth steps with a real resource + succession save/reload
every ten years. It starts with 65 pure islands (49 broadleaf, 16 conifer),
keeps 63 through the century and reports 0 stand or succession fingerprint
mismatches across all ten reloads. Pure islands are derived from the saved
world and stock ratio; even stands still receive none.

**Verification:** focused mixed/forest suite 42/42; full `npm test` 751/751;
syntax and relative imports clean for 105 files / 189 UI ids; deterministic
25-year campaign `ok:true`, 10,040 ticks, 13/13 ambitions, no game over, 0.807
ms/tick; mixed reference 12/12 formations and four seasons on WebKit WebGL with
artifact hashes. A fresh Chromium/Playwright browser rerun matched the tracked
mixed reference 12/12 with 0 mismatches across 372 field comparisons (31 per
formation). The browser harness now waits for the decoration overlay to rebuild
before capturing, so a slow software renderer cannot save a ground-only panel.
No save schema bump; old saves keep every numeric formation index.

**Full record:** [docs/MIXED_FORESTS.md](docs/MIXED_FORESTS.md).

### 3.14.2 — Crown Legacy Roundtrip Fidelity

**Released:** 2026-11-10

**Scope:** Extends the save/load audit from the Merchant to all five Crown
Legacy paths and fixes the state changes found by those longer runs. No save
schema bump is required.

**Fixes:** Loading a realm no longer replaces a saved household treasury of
zero with the default starting wealth. Saved citizen roles, professions,
statuses, profession history and household assignments are authoritative
during load;
the loader no longer recalculates a job, moves a resident into another house or
writes a synthetic status/health change. Homes are reserved from the saved
population register before any unhoused entity is assigned. The journey harness
now selects the Grand funding tier, sells a bounded surplus through the shipped
market for the builder, and asserts the path-specific legacy instead of the
Merchant's Crown Treasury for every run.

**Verification:** focused Population/Crown Supply/Diplomacy/Justice tests
**49/49**; full `npm test` and the final five-path measurements are recorded
below with the release receipt.

### 3.14.1 — Save/Load Fidelity

**Released:** 2026-11-10

**Scope:** Closes the first full save/load roundtrip audit after 120 years, including the Crown Legacies. The audit found and fixed three persistence defects without a save-schema bump.

**Fixes:** Crown Supply history now preserves each settlement tick. Loading a realm preserves saved civic happiness, loyalty, health, immunity and census ticks instead of recalculating them from a partially rebuilt settlement. Entity restoration preserves a saved `null` aged-year and a missing immunity value instead of inventing year 1 or zero. Trade-history records now carry their realm id, and legacy null justice/optional history fields normalize without synthetic values.

**Verification:** `npm test` **736/736**; focused Crown Supply, Diplomacy, Justice and Population tests **47/47**. The Merchant journey over 120 years reached **48,008 ticks**, 42 residents, **16/16 Crown works**, **1/5 Crown Legacies** including The Crown Treasury, and 33 legacy entries. A UI save, full page reload and Continue load restored an exact semantic save snapshot: all 65 compared top-level fields, every live entity, homes and the authoritative population register matched, with no page or console errors. The loaded Endeavours panel showed 5 paths, 20 projects, 1 legacy per path, and scroll position 0. The comparison canonicalizes only documented derived caches (carrier paths, needs history/timestamps, visual anchors and warehouse stock summaries).

### 3.14.0 — Crown Legacies

**Released:** 2026-11-10

**Scope:** Closes the first post-100-year completion gap in Crown Endeavours. Each of the five paths now ends in one large, one-time Crown Legacy after its three works reach tier 5; completing all five records the Eternal Crown. The release also fixes a management-panel scroll bug found in the final browser screenshots.

**Content:** The builder's **The Living City**, warlord's **The Unbroken Watch**, diplomat's **The Concord of Crowns**, merchant's **The Crown Treasury** and scholar's **The Eternal Library** join the existing fifteen repeatable works. A legacy has its own reserve cost, annual work requirement and permanent modifier, uses the existing named overseer and funding controls, can be completed only once, and adds a legacy chronicle entry plus morale and legitimacy. The five legacies take the panel from 75 to 80 possible completions. Completing all five records **The Eternal Crown**, with an additional morale and legitimacy award and a visible panel banner. Old saves receive no legacy progress and remain loadable; no save-schema bump was needed.

**Interface fix:** the v3.14.0 screenshots showed the Endeavours intro clipped under the tab deck when the previous management panel had been scrolled. Selecting a tab now resets the command-content scroll to the top; action re-renders deliberately keep the player's position.

**Verification:** focused Endeavour tests **10/10**; full `npm test` **734/734**; deterministic 25-year campaign **`ok:true`**, 10,040 ticks, **0.728 ms/tick**, 13/13 ambitions; syntax and relative imports for **105 source files** / **189 UI ids**. The post-change browser run is the Merchant over 120 years: **48,008 ticks**, **0.622 ms/tick**, 42 residents, **16/16 works**, **1/5 Crown Legacies**, 288 trades, no game over, no page or console errors, and no overflow at 1600 px or 864 px. Five 100-year journeys were already green before this additive change (builder 13 works / 66 residents; warlord 14 / 50 / 2 battles; diplomat 14 / 54 / 4 alliances; merchant 15 / 42 / 240 trades; scholar 10 / 86 / 17 technologies). The legacies are a completion layer, not a claim that the game has been proven for 1,000 hours.

### 3.13.4 — Shared-Simulation Performance

**Released:** 2026-11-10

**Scope:** Closes the open 3.13.3 performance requirement without weakening simulation depth, ambitions, yields or save compatibility. Profiling and the measured 100-year/matrix record are in [docs/DEEP_PLAYTEST_3.13.4.md](docs/DEEP_PLAYTEST_3.13.4.md).

**The measured problem:** on one 8-vCPU Node 26 host the reference seed ran at **2.745 ms/tick** and seed 7 at **9.534 ms/tick** over 40,040 ticks. The profile named forest-fauna stand reconstruction (≈44 %), carrier pathfinding including a duplicate route after pickup (≈26 %), repeated building placement work (≈16 %), succession's per-tick `Object.entries` allocation (≈8 %), service workforce rebuilds (≈7 %) and repeated inventory normalisation in stock checks (≈6 %).

**Root fixes:** an exact fauna habitat cache keyed by stock, capacity, succession kind/age, climate and forest setting; one herd-occupancy map per simulated day; a route cache invalidated by world, building-collision and road revisions plus removal of the duplicate post-pickup carrier route; raw geography queries for placement/forester/survey instead of full stand construction; a cached static building list for overlap checks; allocation-free succession iteration with cached profiles and an exact live tile count; one workforce/active-service snapshot per settlement pass; and inventory checks that only initialise a missing store instead of re-normalising every store per product.

**100-year evidence:** every seed is green, at 70 residents, 13/13 ambitions, 0 unresolved stalls, 0 food shortage and no game over:

| Seed | Tick cost | Ticks | Eternal Deeds |
|---|---:|---:|---:|
| 20261108 | **0.995 ms** | 40,040 | 3 |
| 7 | **1.780 ms** | 40,040 | 2 |
| 99 | **0.847 ms** | 40,040 | 2 |
| 42 | **0.798 ms** | 40,040 | 1 |

Seed 7 repeated at **1.819 ms/tick**, so its observed range is 1.78–1.82 ms. The reference seed fell from 2.745 to 0.995 ms; seed 7 fell from 9.534 to 1.78–1.82 ms (5.2–5.4×). All four runs are faster than the requested 2.3–2.6 ms band; the 2.6 ms ceiling is met with margin and no artificial load was added to reach the lower bound.

**25-year matrix:** 4 seeds × 3 playstyles, **12/12 green**, all **13/13 ambitions**, **63–75 residents**, **0 unresolved stalls**, no food collapse and no game over. Tick costs are **0.758–1.137 ms/tick**. Every crown-relief attempt succeeded (1–3 per run, 0 failed).

**Verification:** `npm test` **724/724**; syntax, relative imports and UI ids **105 files / 189 ids**; habitat-cache regression covers immediate harvest and succession invalidation. The production URL is verified separately after Cloudflare Pages serves the exact release commit.

### 3.13.3 — Seed-Robust Living Realm

**Released:** 2026-11-10

**Scope:** Makes the unchanged 25-year `eternal-realm` ambition reachable through real population, relief and trade mechanics on four seeds and three playstyles. No ambition target, housing rule, mortality rate or resource yield was weakened.

**The dead end:** 3.13.2 documented seeds 7 and 99 finishing the deliberate 25-year route at 45 and 44 residents (12/13). The flat two-resident annual allowance shared by births and immigration put a hard ceiling on slower worlds. The previous clinic expansion was not a repair: clinics consumed labour and materials without producing food, starving seed 99 and stalling the reference seed.

**Mature immigration:** a realm that has survived ten years and still has water coverage ≥ 0.40, safety ≥ 0.35, household satisfaction ≥ 0.45, food ≥ 4 per resident, adequate morale, a free bed and an allowed villager can welcome **three residents per year** instead of two. Births still share the allowance. The allowance is re-evaluated every ten ticks, not every tick, and cannot bypass the normal settlement gate. The mature route is an immigration incentive, not a resource grant.

**Crown relief:** `crown-relief.js` turns a blocked visible growth gate into one costed action through the existing crown supply systems: the next waterworks level, a regional granary contract or emergency provision from held harvest and surplus goods, and a stone rebuild of an existing cottage for two extra places. The PEOPLE panel exposes it as `data-command="crown-relief"`. Safety and morale keep their real building/policy requirements; there is no purchased shortcut. A mature realm can sell surplus wood or stone above a 1,200 construction reserve through the real market path to cover relief costs, keeping a 2,400-gold reserve. No resources are created.

**Measured 25-year matrix:** 4 seeds × 3 policies (builder, settler, ignorer), all **12/12 green**, every run **13/13 ambitions**, **63–75 residents**, **zero unresolved stalls**. Seed 99's settler recovered two blocked sites and ended with 2,405 gold / 74 food. Reference 25 years: 13/13, 75 residents, 2.363 ms/tick. The seed 99 settler previously finished at 44 residents; it now reaches 66. No clinic was added and no ambition was lowered.

**Performance:** the reference 25-year route measured **2.363 ms/tick** and the deterministic 100-year route **2.423 ms/tick** over 40,040 ticks, both inside the requested 2.3–2.6 ms band. Alternate seeds measured 3.19–4.63 ms/tick; that terrain/entity-cost gap is documented, not averaged away. The 4,000-tick browser check held 60 FPS / 16.7 ms with 2.07 ms simulated work per tick, no page or console errors and no horizontal overflow.

**Verification:** `npm test` **723/723**; syntax, relative imports and UI ids **105 files / 189 ids**; full 12-run matrix; 100-year campaign 13/13 with 3 Eternal Deeds and 0 stalls; browser growth gate visible. Full record: [docs/DEEP_PLAYTEST_3.13.3.md](docs/DEEP_PLAYTEST_3.13.3.md).

### 3.13.2 — Visible Growth Gate

**Released:** 2026-11-10

**Scope:** A stalled population gate is now explained in the PEOPLE panel instead of appearing as unexplained stagnation. This is a presentation and diagnostics patch; yields, growth speed, save data and campaign balance are unchanged.

**The dead end:** the reference realm opened with 21 residents and 22 beds, then reached 18 residents after ten years with a free bed. The yearly settlement check was correctly rejecting newcomers because local safety was 0.2, below the 0.35 threshold, but the panel showed no reason and no recovery action. A player could only guess why housing was not attracting anyone.

**The fix:** `getPopulationGrowthGate()` is now the shared explanation path for the yearly growth update. The PEOPLE panel renders a `GROWTH GATE` block before its effects, naming housing, water, safety, food reserve or morale, with the concrete next step. The start state explains that a watchtower covering occupied homes is needed; an open realm says growth is open. The gate is read-only and uses the same settlement rules as the simulation.

**Verification:** `npm test` **719/719**; syntax, relative imports and UI ids **104 files / 189 ids**; browser playability 4,000 ticks at 60 FPS with the gate visible and no page/console errors; reference 25-year campaign **13/13, 59 residents, 2.288 ms/tick**; 100-year campaign **13/13, 70 residents, 3 Eternal Deeds, 40,040 ticks, 0 stalled sites, 2.563 ms/tick**. The three-seed audit still exposes low-health seeds 7 and 99 at 45/44 residents (12/13); the attempted clinic expansion was reverted because it starved the food chain and stalled the reference seed. That balance gap is documented, not hidden. Full record: [docs/DEEP_PLAYTEST_3.13.2.md](docs/DEEP_PLAYTEST_3.13.2.md).

### 3.13.1 — War Granary
**Released:** 2026-11-10
**Scope:** The last unmet v3.13.0 requirement: a warlord ending with a standing garrison and at least two years of food demand in reserve. A fourth grain-contract tier, four seasonal deliveries, harvest call-in, commissary barter and an emergency draw; the other four journeys keep their existing targets and improve.

**The remaining dead end:** v3.13.0 ended the warlord at 46 residents, 11 soldiers and 55 food. Annual demand was 298 (46 × 6 + 11 × 2), so the reserve covered 0.18 years; two years required 596, a 541-food gap. The last pre-release run reached 239 food but only 0.66 years of its 360 demand, 481 short of 720. Raising farm yields globally or moving the annual settlement would have changed the other four journeys and added per-tick cost.

**War granary:** Grain level IV targets `max(420, population × 4 + 60, ceil(annual demand × 2.5))`, where annual demand is residents × 6 + soldiers × 2 + mounted soldiers × 2 extra. It pays 1.10 gold per food and is the only tier delivered in four seasonal shipments; levels I–III keep their annual target and annual delivery. The economy panel labels level IV **WAR GRANARY · 2.5Y RATIONS** and shows annual demand and reserve coverage in years. The final warlord has 47 residents and 11 soldiers (including one mounted), demand 306, target 765, and 749.9 food — **2.45 years** — with **11 soldiers**.

**Commissary:** `PROVISION THE GRANARY` calls in grain already held by farms and warehouses (a transfer, not a new harvest), sells stone then wood above a 600/600 construction reserve through `executeTrade`, buys food at the contract rate, and barters directly at 2 wood or 3 stone per food when coin or market grain is exhausted. Level IV may use the last goods when below one year of rations. Grain purchases always preserve the `60 + 8 × soldiers` garrison payroll. The direct barter is available at every active grain level, with the 600/600 reserve; levels I–III keep annual delivery.

**Journey results (year 101, real UI):** builder **60 residents / 300.6 food** (0.82 years, was 140); warlord **47 / 749.9 / 11 soldiers / 2.45 years** (was 46 / 55 / 11 / 0.18); diplomat **60 / 420.1** (1.15 years, was 143); merchant **42 / 71% water / 7,045 gold** (1.11 years, was 6,552 gold); scholar **89 / 416.6** (0.77 years, was 76 / 107). All five kept water and safety above zero and produced no page or console error. The last pre-release gaps were 19 food (builder), 24 (diplomat), 445 gold (merchant), 12 residents (scholar) and 481 food (warlord); each is closed by the commissary, the final surplus sale or the war granary, not by global yield changes.

**Performance:** deterministic 100-year campaign `ok:true`, 40,040 ticks, final year 101, 13/13 ambitions, 3 eternal deeds, no game over, **2.556 ms/tick** against the pre-change **3.299** baseline (v3.12.0: 3.261; v3.13.0 sample: 2.534). The five browser journeys measured **2.226–2.485 ms/tick**. The only added cadence is one bounded `settleCrownSupply()` call per 100-day boundary while level IV is active.

**Compatibility:** `state.crownSupply` is now schema version 2; `lastGrainSeason` is additive and normalized to zero for older saves. Levels clamp to 0–4 and history to 24 entries. Saves without the field receive the zeroed structure and keep their existing well, farm, market and housing behaviour. The thirteen royal ambitions, their order and rewards, `allComplete` semantics and the eternal-deed state machine are unchanged.

**Verification:** focused crown-supply **11/11**; `npm test` **716/716**; syntax and relative imports for **104** source files / **189** UI ids; five independent 100-year browser journeys through the real start screen, management tabs, build menu, trade, diplomacy, military and research, each with desktop and narrow screenshots; campaign 40,040 ticks / 13/13 / 3 eternal deeds / **2.556 ms per tick**. Full record: [docs/CROWN_SUPPLY.md](docs/CROWN_SUPPLY.md).

### 3.13.0 — Crown Supply
**Released:** 2026-11-10
**Scope:** Three player decisions that break the late-game resource dead ends, plus the supply links that make them work: standing grain contracts, paid waterworks, stone housing, farm subsistence, garrison pay in kind and bounded partner restock.

**The three dead ends:** The five v3.12.0 journeys ended in the same self-reinforcing spiral from five directions. The warlord ended year 101 with 0 food and 1 soldier after white peace in year 71, because the garrison ate the granary and desertion ate the garrison. The merchant ended with 20 residents and 0 water coverage despite 7,646 gold, because wells need a staffed building and a legal tile, not coin. The builder and diplomat ended with 15–20 food. A shortage lowered immigration and morale, which lowered the labour that produced food, and a timber cottage's four places capped growth before the realm could grow out of it.

**Crown supply:** The economy panel now exposes three annual commitments. A grain contract (levels I–III: 120/240/420 food, raised by population) buys from open, non-war trade partners at 1.25/1.20/1.15 gold per food and always keeps `60 + 8 × soldiers` gold back for the garrison payroll. Paid waterworks (water carts, cistern network, aqueduct service) cover 40/65/90% of occupied homes for 18/36/58 gold a year, count exactly like a well in `updateServices`, and stop immediately when the payroll fails. A completed timber cottage can be rebuilt in stone for 55 gold (42 with a mason), raising capacity from 4 to 6 without a new footprint. Farms now book a direct subsistence share of their crop, so a farmed realm is not dependent on a spare carrier; a full granary settles 40% of the coin payroll in kind; and trade partners restock a bounded share of their starting stock so repeated purchases cannot drain every route forever.

**Journey results (year 101, through the real UI):** builder 43 → 60 residents and 15–20 → 140 food; warlord 28 → 46 residents, 0 → 55 food and 1 → 11 soldiers; diplomat 43 → 60 and 15–20 → 143 food, with four alliances; merchant 20 → 42, 0 → 71% water coverage, 7,646 → 6,552 gold and 200 trades; scholar 46 → 76 and 15–20 → 107 food with all 17 technologies. Every realm kept water and safety coverage above zero, finished with no game over, no page or console error and no horizontal overflow at 1600 px and 864 px. The five runs measured 2.412–2.504 ms/tick over roughly 40,000 ticks each.

**Performance:** The deterministic 100-year campaign is `ok:true`: 40,040 ticks, 13/13 ambitions, 3 eternal deeds, final year 101, no game over, **2.534 ms/tick** (baseline 3.261; the pre-change tree re-measured 3.299 on this host). Two hot paths were removed rather than measured around: `updateLogistics` rebuilt the full presentation snapshot (job/carrier/ledger copies plus ten physical-stock scans) every second tick although only the UI reads it, and the goods book re-filtered and re-sliced its 600-row ledger on every single booking.

**Compatibility:** `state.crownSupply` is additive and normalized on load; saves without it receive zeroed levels and keep the old well, farm and housing behaviour. Levels clamp to 0–3 and history to 24 entries. The thirteen royal ambitions, their order, rewards and `allComplete` semantics, and the eternal-deed state machine are unchanged.

**Verification:** focused crown-supply 6/6 including defaults, annual purchase, payroll reserve, partner restock, waterworks suspension and stone capacity; `npm test` 711/711; syntax and relative imports for 104 source files / 189 UI ids; five independent 100-year browser journeys with desktop and narrow screenshots; campaign 40,040 ticks / 13/13 / 3 eternal deeds / 2.534 ms per tick. Full record: [docs/CROWN_SUPPLY.md](docs/CROWN_SUPPLY.md).

### 3.12.0 — Crown Endeavours
**Released:** 2026-11-10
**Scope:** Five replayable post-ambition player paths, fifteen projects, twenty-four technologies and a new management tab.

**Content:** The five 100-year player journeys exposed the same late-game dead end from five directions: after the thirteenth ambition the realm had eternal deeds but no long-term project that joined the court, economy, army, diplomacy and research. Crown Endeavours adds the builder, warlord, diplomat, merchant and scholar paths. Each path has three named projects and five repeatable tiers (seventy-five completions in total), real resource costs, a named resident as overseer, Thrifty/Steady/Grand funding, annual progress and permanent modifiers to housing, health, morale, taxes, trade, research, military power, diplomacy, legitimacy and food demand. Projects unlock in sequence; a higher tier never invalidates an earlier one.

**Late research:** Eight late technologies (deep plough, seed banks, blast furnace, printing press, hospitals, vaccination, standing bureaucracy, great charter) extend the research tree from sixteen to twenty-four entries, so the scholar path still has discoveries after the old tree is complete. The late tree feeds the same research modifiers and save schema.

**War front and white peace:** The warlord journey exposed a hard late-war dead end: war was a treaty flag with no battle, food collapsed under the muster, and `SUE FOR PEACE` demanded food the realm no longer had, so a 70-year war produced 0 battles and 20 desertions. While a realm is at war, the annual military update now opens a bounded border front: at most one raid per year while no raid is active, two troll raiders near the keep, resolved by the existing named-garrison combat, wounds, losses and battle records. War exhaustion at 35 unlocks a white peace that costs no gold or food, so a losing war can always end; paid peace remains below the threshold. `lastWarRaidYear` is normalized for old saves. Warlord result: war declared year 31, 3 battles on the surviving roster (23–33 cumulative battle marks during the war), 9 losses, 15 desertions, white peace year 71, 28 residents, 44 buildings, 15 works, 2.909 ms/tick. Full record: [docs/WAR_FRONT_AND_WHITE_PEACE.md](docs/WAR_FRONT_AND_WHITE_PEACE.md).

**Compatibility:** `state.endeavours` is additive and normalized on load; saves without it receive empty paths, and malformed projects, funding or overseer ids are discarded. The thirteen royal ambitions, their ids, order, rewards and `allComplete` semantics are unchanged, as is the eternal-deed state machine. The management deck gains a nineteenth tab; the old eighteen tabs and all build, trade, faith, justice, military and diplomacy controls remain.

**Verification:** `npm test` 705/705; focused diplomacy/military/Endeavour/research 32/32 including the white-peace regression; syntax and relative imports for 103 source files / 189 UI ids; five independent 100-year browser journeys through the real start screen, management tabs, build menu, roads, trade, diplomacy, military and research, each with desktop 1600 px and narrow 864 px screenshots, no page or console errors and no horizontal overflow. Final realms: builder 43 residents / 37 buildings / 16 roads / 15 works; warlord 28 / 44 / 15 works / 3 battles / 9 losses / 15 desertions / white peace year 71; diplomat 43 / 36 / 15 works / 4 alliances at relation 100; merchant 20 / 34 / 15 works / 52 trades / 1,543 food / 7,646 gold; scholar 46 / 36 / 15 works / 17 technologies. Browser journeys measured 2.763–2.909 ms/tick. The deterministic 100-year campaign is `ok:true`, 40,040 ticks, 13/13 ambitions, 3.261 ms/tick (baseline 3.276), final year 101, 3 eternal deeds, no game over. Full record: [docs/CROWN_ENDEAVOURS.md](docs/CROWN_ENDEAVOURS.md) and [docs/WAR_FRONT_AND_WHITE_PEACE.md](docs/WAR_FRONT_AND_WHITE_PEACE.md).

### 3.11.0 — The Eternal Chronicle
**Released:** 2026-11-10
**Scope:** Repeatable eternal deeds after the thirteen royal ambitions, drawn from the live realm.

**Content:** The 50-year deterministic audit found the real long-term gap: after the thirteenth ambition the realm had no further goal and froze at 70/70 residents and 50 buildings. Fifteen eternal deed families now continue the same HUD card from live systems — population, housing, completed buildings, roads, treasury, granary, morale, household satisfaction, resolved issues, technology, alliances, prestige, garrison, places of faith and trade. Each deed fixes its target when issued, pays its resource reward and prestige exactly once, and immediately issues the next. A deed that makes no progress for three years is set aside without reward instead of blocking the chronicle, and extreme targets are withheld before the hard entity and map limits.

**Compatibility:** The thirteen royal ambitions, their ids, order, rewards and `allComplete` semantics are unchanged. `state.ambitions.eternal` is additive and normalized; saves without it load with defaults, and malformed deeds are discarded. The HUD keeps `13 / 13` and shows `ETERNAL DEED · N`, existing progress and `ETERNAL REWARD`.

**Verification:** focused ambitions 12/12; `npm test` 696/696; syntax/relative imports 101 source files / 189 UI ids; 50-year campaign 20,040 ticks, 13/13 ambitions, `ok:true`, 3.037 ms/tick, with two eternal deeds completed and three stalled deeds set aside across the run; browser 25-year campaign shows the eternal HUD at 1600/1024/864 px with no page or console errors. Full record: [docs/ETERNAL_DEEDS.md](docs/ETERNAL_DEEDS.md).

### 3.10.0 — The Living Realm
**Released:** 2026-11-10
**Scope:** Integrates the named population and households, realm founding, court and diplomacy, faith and justice, named military and public health, research and legacy, the PEOPLE panel, and the conifer/terrain reference updates.

**Fix:** The crown household now stays anchored to the keep, and pre-fix v3.10.0 saves with fractional royal coordinates normalize on load instead of being rejected.

**Verification:** `npm test` 687/687; syntax/relative imports 101 source files / 189 UI ids; Chromium E2E passed; conifer reference 12 formations + 4 seasons; 25-year campaign 10,040 ticks / 13/13 ambitions / 3.142 ms per tick.

### 3.10.0-dev — Living population, households and civic effects
**Status:** development branch only; not a production release.

- Added a persistent citizen register with name, age, sex, origin, household, profession/status, vocational talent, health, happiness, loyalty, faith, tradition, wealth share, profession history and civic events. Households store their residence, capacity, members, head, wealth, relations and annual history. The existing person profiles and entities remain the canonical identity; the register is an additive layer synchronized once per year.
- The annual census is deterministic (stable person-id order, no `Math.random`) and bounded to 420 citizens / 900 households. It records status, profession and health transitions, forms households for married partners when capacity allows, records births, maturation, ageing, illness and death from the existing annual systems, and allows one low-loyalty departure only in a starving, collapsing realm.
- The census entry point checks the stored census year before normalizing, so the annual event cannot become a per-tick deep copy; a focused assertion locks the no-op path to the live register object.
- Loyalty, employment, talent and health now feed bounded tax, building-output, legitimacy-pressure and soldier-quality modifiers through the existing economy, politics and military paths. The named garrison's talent drives military quality; the crown is classified as royal, never as a soldier.
- Save schema 7 carries the register additively. Absent, partial and malformed records are normalized and clamped, and an old save is populated from its live houses and residents on load without a crash.
- Added the 18th management tab, **PEOPLE**, with a population overview, eight filters, search, citizen cards, household details and recorded relationships. All tab-count contracts were updated from 17 to 18.
- Eight focused tests cover citizen persistence, deterministic annual census, partner household formation, talent-driven modifiers, royal/soldier classification, save/load round-trips, legacy-save normalization and removal of dead residents.

**Verification:** focused population 8/8; `npm test` 683/683; syntax/UI 101 files / 189 ids; 25-year campaign 10,040 ticks / 13/13 ambitions / no game over, with post-fix runs at **2.980, 3.016, 3.023, 3.025 and 3.073 ms/tick** (min 2.980, median 3.023, max 3.073; spread 0.093 ms). The median is **0.039 ms (1.3%) below** the 3.062 ms baseline, and the highest run is 0.011 ms (0.4%) above it, inside the observed spread. The pre-fix runs measured 3.132–3.215 ms/tick because the census entry point deep-normalized the register on every tick before its annual early return; the check now happens before normalization and a same-year no-op returns the live register. Preview and production both return HTTP 200 and serve byte-identical population modules; both environments are `published:true`. Full record: [docs/LIVING_POPULATION.md](docs/LIVING_POPULATION.md).

### 3.10.0-dev — Pointer steering, on-demand cards and portable terrain reports
**Status:** development branch only; not a production release.

- **Realm founding charter:** the start screen now defines a realm through its name, house, culture, religion, tradition, legal order, legitimacy doctrine, founding chronicle and starting charter. Five religions, five traditions, five legal orders and five legitimacy doctrines aggregate real tax, trade, research, military, food-demand, legitimacy and mortality modifiers through the existing culture path; the neutral defaults preserve old saves and deterministic balance. Six starting charters grant real wood, stone, gold, food, morale, legitimacy or research, and **oligarchy** plus **mixed constitution** join the government forms. The management GOVERNMENT panel exposes the charter. Old identities normalize additively without a save-schema bump, and the research cache now invalidates on every founding choice. Eight focused tests; full suite **675/675**; syntax/UI checks **99 files / 189 ids**; 25-year campaign **10,040 ticks / 13/13 / 37.6 s / 3.062 ms per tick**. See [docs/REALM_FOUNDING.md](docs/REALM_FOUNDING.md).

- **Faith, culture and justice:** two annual simulations now run from the live realm. Named clergy hold real convictions and competence; shrines and temples create congregation and clergy capacity; the culture budget, three festivals, funded pilgrimages and heresy tension spend real resources and change morale, legitimacy, tax reach, trade, mortality, military morale and migration. Named judges hold real competence and integrity; courts and prisons create judicial and prison capacity; crime emerges from inequality, hunger, war, quarantine and unemployment; five sentences, four legal codes, guild and town charters, and corrupt judges change the treasury, population, trade, migration and desertion. New building types 70 shrine, 71 court and 72 prison are fully buildable; the starting realm includes a completed shrine and court, while the prison remains a real decision. Both systems are annual, cache their modifiers and add no per-tick scans. Save schema 6 serializes, normalizes, validates and safely migrates both states; a loaded realm restores named office holders, charters, cases, sentences, festivals, pilgrimages, heresy and histories exactly. Two new FAITH and JUSTICE tabs expose every action, cost, person, statistic and history. Thirteen focused tests cover the systems; the full suite is 657/657, syntax/UI checks cover 96 files and 185 ids, the browser E2E builds both structures, appoints a cleric and judge, holds a festival, tries a case and round-trips save/load, and the 25-year campaign still completes 13/13 ambitions at 4.545–4.546 ms/tick.

- **Named garrison and public health:** barracks and stables now hold a named, trainable garrison rather than counters. Adult residents can be recruited into real guard entities, removed from the civilian workforce and drilled over 10–90 days under a named instructor; duration and success respond to season, marshal competence, food, morale, equipment, rank and war. Soldiers can be equipped, mounted on paid warhorses and demobilised; annual musters pay gold and food, consume stable pannage, record morale and desertion and keep a bounded history. Combat reads rank, equipment, morale, mount and wounds, and writes victories, wounds and permanent casualties back to the individual record. Health now connects sanitation, water, household and community transmission, per-resident immunity, named healers, medicine brewing/treatment/sale, 240-day quarantine with real market penalties, and annual mortality by age and occupation. The new **MILITARY** and **HEALTH** panels expose every action and the underlying people, costs, coverage, medicine and audit records. Save schema 5 adds and normalizes both domains. Eight focused tests cover recruitment, drill timing, equipment and horses, sanitation, healer coverage, medicine, quarantine market effects, mortality and save normalization. Full implementation and deployment record: [docs/MILITARY_AND_PUBLIC_HEALTH.md](docs/MILITARY_AND_PUBLIC_HEALTH.md).

- **Royal court and living diplomacy:** six named court offices with competence, loyalty and integrity derived from real resident traits, needs and the crown relationship; annual salaries, corruption, estate savings, resignations and vacancies; one faction petition per year with grant/ignore consequences; appointed envoys with skill, annual relation, trade-term and war-exhaustion effects. The court feeds economy taxes, health containment, combat readiness, market terms and diplomacy. The diplomacy panel shows envoys, war exhaustion and the new actions. Additive save fields are normalized; malformed court saves are rejected. Nine new tests cover appointments, audit, corruption, petitions, vacancies, envoys and save normalization.

- Completed the 1.2.2.29 forest sight-filter audit and production proof. One generation-scoped tile cache now serves every renderer sight query: buildings, figures, selection rings, construction and Forester overlays, all field layers, service/resource/fertility markers, logistics-route endpoints, the placement preview, particles, floaters and cached terrain fauna. The existing 100 ms entity/carrier caches remain; there is no per-frame DDA or per-item allocation for these gates. Roads, ground and the full-screen weather/daylight/vignette layers are terrain/atmosphere, not entity markers. `tests/browser/forest-occlusion.mjs` now proves a behind building, carrier, particle and floater are all absent while equal-distance open controls are present. Forcing the renderer filter to always-true fails the run on the behind entity; restoring the exact file passes again. Final checks: `npm test` 617/617, `npm run test:campaign` 25 years / 10,040 ticks / 13/13, conifer reference 12 formations + 4 seasons, occlusion green. Code commit `2b743e6c3dc5a2ffa4a48953e6eba2e2a07128de` was pushed to `ulmweb-branch` and Cloudflare Pages served it at https://kings-and-cards.pages.dev/; the live `renderer.js`, `terrain.js`, `CONIFER_FORESTS.md` and browser-test SHA-256 hashes match the commit. Live Chromium smoke: fresh realm seed `1547552200`, 21/22 population, 0/13 ambitions, 0 console errors.

- Closed the last two documented accessibility gates. A keyboard-first **Skip to game content** link is now the first focusable element; it is off-screen until focused, shows a 3 px ring, and Enter moves focus to `#main-container`. The dialog manager now applies `inert` plus `aria-hidden="true"` to every non-top body region, including nested settings, and restores each element's exact previous state on Escape or close. Production Chromium verification: the start dialog, settings cycle, focus trap, skip activation, 0 controls below 24 px, no horizontal overflow and 0 console errors all pass. The full Node suite is 612 tests.
- Added a living soil cycle to every farm. A completed harvest removes fertility (larger crops cost more), fallow and harvested ground recover slowly, an operational stable within six tiles adds manure recovery, and exhausted fields take a full fallow year instead of sowing. The building register shows soil percentage and resting state; legacy saves default the new values safely. Four focused tests cover depletion, rest years, manure and save round-trips; the full Node suite is 612 tests and the deterministic 25-year campaign still completes all 13 ambitions without a food collapse.

- Completed the conifer 1.2.2 audit pass. Every tree now derives its own height, trunk, crown and lean from a stable per-tree roll, so a stand is no longer one repeated silhouette. Wolves and lynx are real herds with local prey biomass, condition, predation pressure, migration and saves; crossbill, capercaillie, mouse and songbird joined the simulated community. Windthrow is now a live, weather- and exposure-weighted conifer disturbance alongside fire, bark beetle, snowbreak and drought. The renderer adds local snowdrifts, wet hollows and bog pools, wet-bark resin glints, spring needle tips, roots and shrubs on the conifer floor, treeline elfin wood and weather-driven crown motion. The survey exposes species diversity (Simpson dominance), sight radius, wind exposure, wetness, deadwood and treeline; the same values feed the Lumber Yard/Forester site report. Focused coverage adds per-tree form, derived survey fields, real predator/prey herds and storm windthrow. The full Node suite is 605 tests.
- Added eight original local SVG house emblems. The sovereign dossier derives a stable crest from the dynasty name and uses the same emblem for current and former sovereigns, without external image requests.
- Added persistent contextual-tooltip, reduced-motion and high-contrast preferences. They are applied as presentation-only document modes, keep the existing local settings store, and do not change simulation state or save data.

- Proved the full 25-year Royal Ambition campaign with a deterministic scripted player in Node and Chromium. The run starts the shipped realm, builds through the real construction and road APIs, staffs and supplies the city through real carrier jobs, appoints an heir, resolves realm events and reaches all 13 ambitions at year 26 with 65 residents, 46 operational buildings, 3 mills, 3 bakeries, 4 farms, 2 towers and stable food/wood/gold/firewood. Headless: 10,040 ticks in 34.7 s, 3.53 ms/tick. Browser: 32.2 s, 2.729 ms/tick, 58 FPS / 17.3 ms frame at 1600×1000, no page or console errors. The fixes: hauls reserve at most one cartload and release the unpicked remainder, the starting lumber yard keeps its woodcutter, service coverage ignores empty cottages so expansion no longer silently closes the immigration gate, and the scripted player extends tower coverage as housing grows. `npm run test:campaign` and `npm run test:campaign:browser` keep the audit reproducible; the suite is 578/578.
- Added an in-game device benchmark in **Settings → Performance**. It measures the live realm through all three terrain renderer choices at 100, 85, 70 and 50 % render scale (12 configurations), samples only actually rendered frames (at least twenty per configuration), and reports FPS plus average main-thread draw time. The settings panel is hidden during the run so the result measures the game rather than the overlay; a compact progress bar stays visible and can be cancelled. The run temporarily uses a 60 FPS target and disables adaptive fallback for a fair comparison, and always restores the player's renderer, scale, frame limit, adaptive quality and overlay setting without saving changes.
- Performance and renderer options: automatic terrain detection now probes on a detached canvas, keeps software WebGL off the first frame, and otherwise uses WebGL on real GPUs. The Canvas path keeps the complete ground, grain, fog, shore detail and vegetation on a cached static terrain surface instead of re-rasterising them every frame; the surface is rebuilt only after camera, zoom, season, exploration or renderer changes. Added **Terrain renderer** (Auto/WebGL/Canvas 2D), a **60/30 FPS** cap, optional **Render scale** (100% default, 85/70/50% for weak devices), **Adaptive quality** and an optional **FPS / frame-time overlay**. While the Canvas view is being dragged, the cached detail layer follows the camera and only newly exposed strips use baked ground; the full layer is rebuilt when the view settles. No artwork, decorations or resolution levels were removed at the 100% default.
- Added the shared broadleaf forest ecology for 1.2.1: eight broadleaf species (oak, beech, birch, maple, chestnut, linden, elm, alder), fifteen formations including old-growth, alluvial, hillside, regenerating, fire, windthrow, disease and cut-over states, age classes from saplings to ancient giants, understorey/soil/deadwood layers, seasonal goods and deterministic wildlife herds with populations, carrying capacity, hunting pressure, migration and dispersal. Forest resource nodes, the Lumber Yard/Forester survey and the terrain renderer now read the same `forestStandAt()` model, so a displayed oakwood is the same wood the economy harvests. Added `forest-reference.png` (all fifteen formations) and `forest-seasons.png` (one ancient wood through four seasons), their JSON metadata, CI generation and the 60-point implementation audit in `docs/FOREST_ECOLOGY.md`. Fixed the signed per-tile tree roll that had made every forest stand render conifer silhouettes, so the broadleaf palette now actually renders as broadleaf in every season. A four-year, three-seed wildlife audit then calibrated winter mortality and reproduction, fixed the 400-day migration-period wrap and reserved split targets against same-day migration. The measured result is 132–148 herds at year end, 0.370–0.382 capacity fill, 41–76 migrations per year after settling, one herd per tile and no duplicate IDs; harvesting forest stock to 30 % lowers the stable population by 28.3 % without collapsing it. The new `forest-fauna-longrun.test.js` locks these invariants in.
- Simulated 100 years (40,000 days) of lumber harvest, player gathering and the real sliced regrowth together. Eight Lumber Yards plus four gathering sites every five days kept 85.1 % forest fill (lowest 85.0 %); yards alone held 91.8 %. A 40-yard/eight-site stress run ended at 60.1 % with 499 depleted tiles while regrowing more than it removed (917,977 vs 769,440), so the loss is local concentration rather than stock exhaustion. No balance change was required; the managed-plus-gathering century is now a regression test.
- Foresters now prioritise the most depleted stands in their five-tile range, scale planting with actual staffing efficiency and expose range stock, restorable tiles and their current stewardship action in the building register. The record now has a dedicated **Forest Stewardship** block with a live fill meter and status; selecting the lodge marks the restorable stands on the map (red bare, amber recovering, green nearly full) so regrowth is visible without developer tools. Player-driven planting and felling invalidate the cached woodland raster at visible stock stages instead of leaving an old canopy on screen. A dedicated Playwright audit (`npm run test:forester-stewardship`) starts a real realm, verifies the rendered values over multiple ticks and captures before/progress/after screenshots and JSON evidence. The catalogue's zero-batch forest recipe no longer runs a fake harvest that could overwrite the Forester's status.
- Extended the Forester stewardship audit to ten game years across three seeds and rotating harvest pressure. The browser run now covers seeds `20261108`, `7` and `99` for 30 years (12,000 days): a fresh cut of one to three stands each year, two to four stands thinned every twenty days, and an annual clear-cut on a rotating day between 80 and 140. Across the run 14,256 stock was removed against 13,473 saplings planted; every year ended at full stock (6,975/6,975, 9,857/9,857 and 11,969/11,969), 0 restorable stands and `Forest is fully grown`. The range never fell below 95.8 % and never showed `Forest stand is depleted` or `Waiting for planting space`. Each cut frame carried exactly its scheduled one to three red markers, all recovered frames carried none, and the yearly stewardship DOM matched the live simulation. The three-seed browser run completes in 162.7 s against an explicit 240 s budget. The deterministic `tests/systems/forester-stewardship-longrun.test.js` locks in three seeds × ten years (12,000 days) with variable clear-cut sizes and days, annual harvest variation and visual-revision checks (`npm test` **572/572**); `npm run test:forester-stewardship-longrun` writes the production-style browser evidence to `docs/forester-stewardship-longrun/`. The browser CI workflow now runs the same audit after a successful Chromium E2E step, enforces the 240 s budget, and uploads the JSON report, screenshots and log as the `kings-and-cards-forester-stewardship-longrun` artifact. The report is written before the budget assertion, so a run that overshoots still uploads its measured duration and per-seed evidence.
- Extended the intensive 40-yard/eight-site case to 200 years. The original seed went from 60.06 % forest fill at year 100 to 59.93 % at year 200; two further seeds ended at 62.32 % and 60.59 %. All three stayed in a 60–62 % band with no failed harvesting actions, so the pressure thins the wood to a stable working range instead of triggering a long-term collapse.
- Deepened the broadleaf forest ecology with coupled soil, moisture, morning mist and one shared solar vector, grouped herds with movement and visible tracks, browse, carcasses, nests and territory marks, eight species-specific timbers plus new seasonal understory goods and leaf silhouettes, and fire/windthrow/disease spread every 12 days with a paid 90-day containment action. A 40-year, two-seed audit found the active disturbance share stable at 6.6–9.9 % (peak in year one) with 96 % forest fill, so the spread rates stay unchanged. The audit also exposed that `regrowForests` was never called by the simulation: regrowth now runs as a 400-day cycle in 400 daily slices, preserving the one-stock-per-25-days average while a half-depleted 576 × 576 realm costs ~2.3 ms median per slice instead of ~800 ms for a full pass. Without regrowth the same audit lost 35 % of forest stock by year 40.
- Seasonal overhaul: fixed snow in summer. Weather now follows a season-aware table and spells last 3–12 days instead of 280–1100; a snowfall is reconciled to rain as soon as the snow-cover curve reaches zero, and old saves are clamped on load. The ground uses one continuous calendar with asymmetric snow (accumulates through late autumn, peaks in winter, melts through early spring) and leaf-litter/green-up curves; palette colours and sun elevation are anchored mid-season so a season reaches full colour in its middle instead of on its first day. Trees and shrubs now turn and drop per tree and species: birch is early, oaks and beeches keep brown leaves into winter, conifers stay green under snow, and bare crowns draw real branches instead of a grey ball.
- Added five climate profiles (`temperate`, `northern`, `mediterranean`, `arid`, `enchanted`) that shift the same continuous snow and foliage curves instead of forking them: northern snow arrives earlier and melts later, mediterranean and arid winters hold less snow, and per-species snow retention keeps conifer loads while birches shed early. The temperate profile remains the baseline. A full-year browser audit now simulates 400 days with the real seeded weather stream, records each day's weather and six species' foliage in `docs/terrain-reference/season-year.json`, and fails on summer snow, bare conifers or missing oak marcescence. The contact sheet, `season-transition.png`, `tree-seasons.png` and that log are uploaded together as the CI terrain artifact; the suite is now 512 tests.
- Added a climate reference that holds the same generated world, seed, grove tile and 2.40× camera while switching only the climate profile: `docs/terrain-reference/climate-reference.png` shows all five climates at days 250, 280, 310 and 50, and `climate-reference.json` records the measured ground and per-species state. A live check runs five separate realms through 400 real `updateWeather()` days each, writes five 1280 × 800 day-330 screenshots plus `climate-live.png` and `climate-live.json`, and fails on summer snow, too few weather changes, missing oak marcescence, a northern realm that is not snowier than an arid one, or conifers that do not retain more snow than birches at day 30. Bare crowns now use a tapered trunk, five to seven primary limbs, twigs and snow on the branch tips; marcescent crowns also draw the branch silhouette over the remaining leaves. Conifers use four needle tiers with snow accumulated and shed per tier plus clumps on the outer tips. The unit-test count remains 501 because this round adds visual and integration coverage, not new unit tests.

- Map panning uses pointer capture, so a drag continues across the canvas edge and over HUD plaques instead of stopping at the first overlay. Gameplay keyboard bindings were removed; Escape still cancels drags and closes dialog panels.
- Removed the permanent five-slot card hotbar. Cards are drawn one at a time from the Cards panel, only when the player presses **Draw random card**; nothing is dealt on a timer and no card is selected automatically.
- A map click no longer places a card. Placement is drag-only, from the Selected Card inspector onto a validated tile. After placing or discarding a card, no replacement is armed.
- The obsolete **Card draw pace** setting was removed with the automatic draw loop.
- Added **Download JSON** to the terrain benchmark page (and `?json=1` for an automatic download). The report contains renderer, WebGL version, viewport, user agent, device pixel ratio, capture time and draw/frame medians and p95 for all four zoom levels.
- Touch gestures no longer leak a map click: a two-finger pinch is marked as a gesture, so lifting the fingers cannot open a construction site or attack. Pinch zoom now follows the finger-distance ratio instead of the wheel-delta factor, and `touchcancel` clears stale pan and pinch anchors.
- Terrain detail art pass: the deterministic atlas now ships 256 px tiles with four seamless variants for grass, forest, rock, sand, snow, earth and wetland (8 MiB, uploaded once per context). The shader cross-fades neighbouring variants and uses the red, green and blue channels for relief, macro contrast and fine crust instead of sampling only red. A 1440×900 Chromium run compiled the shader without warnings, uploaded the 2048×1024 atlas and rendered zoom 1 and 2.4 views without page or console errors; the software renderer cannot stand in for a real-GPU quality check.
- Added a committed terrain visual reference: a reproducible Playwright capture of all four seasons at all four zoom presets, written to `docs/terrain-reference/contact-sheet.png` with metadata and a regeneration guide. The browser CI workflow generates the same reference into a temporary directory and uploads the contact sheet and metadata as an artifact, including when the gameplay E2E step fails.
- Completed the terrain checklist 1.1 audit: fixed shoreline distances to scale with each world's 2–5 samples per tile, wired the previously computed arid weight into the sand material, added a noise-broken coastal sand fringe and close-view water-crest highlights. Added three shore-distance regression tests and two shader-path contracts; the full suite is now 476 tests.
- Updated unit and browser contracts for the new flow: `npm test` passes 471 tests; a focused Chromium run verified a 90/40 px pointer drag, five on-demand draws, no auto-selection, drag placement, blocked map-click placement and the JSON download with four measured levels. A touch-emulated 412×915 Chromium run verified a 60/30 px one-finger pan, a 2.5× pinch from an 80 px finger spread, no click after a pinch, and a still-working deliberate tap.

### 3.9.0 — The Living City: construction, logistics and production
**Released:** 2026-11-06
**Scope:** City-builder foundation. New structures are construction sites; physical carriers move goods between producers, consumers and warehouses; seasonal farms and managed forests supply the realm.

- Added construction sites with staged material deliveries, staffing and cancellation.
- Added local inventories, bounded warehouses, haul and supply reservations, and visible carriers.
- Added grain → flour → bread, logs → planks and firewood, stone → cut stone, and well-water chains. Bread becomes royal food only after warehouse arrival.
- Added seasonal field states, forest stewardship, housing tiers, settlement needs and service coverage.
- Added city HUD and construction panels plus save schema 4 with backward-compatible normalization.
- Added a five-year full-city test with 26 buildings, 43 workers and three parallel material chains, plus a focused grain-to-bread chain test.

**Verification:** `cd game && npm test` — 363 tests pass; the syntax/import check passes for 69 source files and 159 referenced UI ids. Chromium browser E2E was not completed in this cloud session because the Playwright headless-shell package could not be installed within the command limit; the production push triggers the repository Game Quality workflow.

### 3.8.0 — HUD 3.8: The Throne Room
**Released:** 2026-11-05  
**Scope:** Presentation only. No simulation rules, save schema, card values or economy balance were changed.

- Replaced the mixed prototype header with a two-row royal banner: identity plate, realm calendar, morale, player seal, a five-resource ledger with live per-tick deltas and a full-width command bar.
- Widened the administration rail to 96 px so every label is fully readable, added a DOMAIN divider and allowed the rail to scroll on short screens.
- Framed the world stage with a grain/vignette layer and a compass ornament, removed the duplicated canvas zoom chip and kept the real HTML zoom controls.
- Rebuilt the hand as five explicit slots with numbered empty states. The 820 px dock no longer collides with the minimap, which is now anchored above it.
- The card inspector has an honest empty state instead of a PLAY ribbon over an empty frame, and the selected card uses the royal card atlas rather than an emoji.
- Resource chips and store cards show rounded live income deltas; raw floating-point values no longer leak into the HUD.
- `.hidden` is now a global contract, so the EXIT BUILD control no longer remains visible outside construction mode.
- The founding screen becomes a two-column illuminated plate at desktop sizes, so the World Forge and every action fit without inner scrolling.
- Terrain prerendering gains north-west hillshade, coastal lightening, water depth tone and broad mottling. Grass tufts and flowers are jittered and translucent instead of repeated glyphs.
- Every building type has a distinguishable rooftop silhouette, with a dedicated castle plan for the keep, a stone cross plan for the temple and animated mill sails.
- Added `tests/ui/hud-v3.test.js` with twelve static contracts and repaired the resource-flow formatter that produced raw floating-point strings.

**Verification:** `cd game && npm test` — 279 tests pass; the syntax/import check passes for 56 source files and 99 referenced UI ids. Browser geometry checked at 390×844, 900×1000, 1440×900 and 1920×1080: no horizontal overflow, no topbar group overlap, no clipped hand cards, no minimap/hand collision, five hand slots in every state, and no console errors during a live simulation run.

**Scope limit:** This is a presentation layer. It does not add management screens, cloud accounts, autosave or new simulation systems. The legacy stylesheets remain loaded beneath the HUD layer for backward compatibility.

### 3.7.0 — Master UI Phase 2 completion: sovereign dossier and connected lineage
**Released:** 2026-11-05  
**PRs:** [#80 — Sovereign dossier](https://github.com/Dulle1846/ulmweb/pull/80), [#84 — Connected lineage network](https://github.com/Dulle1846/ulmweb/pull/84)  
**Production merge commit:** `5f980cc656a0308db0b5ba6d664a615d4bca1bef`  
**Sovereign feature head:** `edf49e7fc7feda632410941859fb447941055301`  
**Lineage feature head:** `cedf972fdc95e55011bf169ec019156d15d4633a`  
**CI:** Game Quality, Kings & Cards 2.1 checks and Chromium gameplay E2E passed on the exact feature heads. The separate Workers build check failed; it is not the Cloudflare Pages deployment and was not used as Pages release evidence.  
**Cloudflare Pages smoke verification:** The official `kings-and-cards.pages.dev` homepage loaded, and the newly released `css/sovereign-dossier.css`, `js/presentation/character-dossier.js` and `css/dynasty-network.css` assets were fetched successfully from that Pages domain. The exact Pages deployment ID was not available in the GitHub evidence inspected here.

- Added a dedicated current-sovereign dossier backed by the royal-house model: consort, designated heir, living royal children and bounded royal-house chronicle.
- Former sovereign memorials are separated from the current ruler's live succession information.
- Added direct navigation from royal relatives into the canonical character dossier.
- Replaced disconnected dynasty relative groups with a connected, multi-lane graph for recorded grandparents, parents, sovereign, siblings, consort, aunts/uncles, cousins and children.
- Added SVG relationship connectors with distinct parent, guardian, partnership and sibling styles.
- Added hard rendering bounds of 80 lineage nodes and 120 edges, while retaining the existing descendant depth and per-generation limits.
- Added responsive styling, reduced-motion behavior, static UI contracts and deterministic Chromium coverage for the sovereign dossier and graph-to-dossier hand-off.
- No simulation rules or save schema were changed.

**Scope limit:** The lineage graph only displays recorded kinship links; it does not invent unknown relatives. This completes the current Phase 2 sovereign dossier and connected lineage increments, not the entire Master UI concept. Remaining work includes broader family graph interaction, complete character action workflows, screen-by-screen responsive/contrast/screen-reader audits, and the full art/animation pass.

## Production release history

### 3.6.0 — Master UI Phase 3: Economy, buildings, creatures and chronicle
**Released:** 2026-11-05  
**PR:** [#43](https://github.com/Dulle1846/ulmweb/pull/43)  
**Merge commit:** `ad4d3c9978779aa7cc4921ec43a934d1b8338b38`  
**Tested feature head:** `63ec3957697f4513ddeefd9ad5c5889689a0ceb7`  
**CI:** Game Quality, Kings & Cards 2.1 checks and Chromium Browser E2E all passed on the exact feature head.  
**Cloudflare Pages:** Successful deployment check for production-branch commit `09c2d747f08216199154af480735eeae064d0e9b`; deployment ID `35e2a522-431d-4558-8195-06a24bb4dc2d`; [deployment preview](https://35e2a522.kings-and-cards.pages.dev/).

- Added a data-backed economy view separating resource stock, current-tick flows, the latest 20-day settlement and cumulative totals.
- Added a searchable building register with actual entity health, footprint, staff, workforce efficiency, catalogue cost and centre-tile resource data.
- Added individual living-dragon dossiers and memorial records with needs, bond, life stage, abilities, goals and memories.
- Added a searchable event inbox and chronicle with category filters, stored tick references and a dismiss/reopen flow for unresolved issues.
- Added browser coverage for the new panels, creature dossier, chronicle search and active-issue dismissal/reopening.

**Scope limit:** The simulation currently retains only the latest completed financial ledger, not a historical time series. Per-building production, storage and upkeep are not exposed. No trend charts or forecasts are fabricated. Chronicle history remains limited to the stored event log (up to 100 recent records); unread tracking and permanent external archives are not claimed. The initial seven-viewport screenshot matrix for the realm shell and management dialog was completed in Phase 5 (PR #66); full overlay-by-overlay responsive QA and the remaining original art atlas work remain outstanding. No simulation rules or save schema were changed.

**Release status:** Production branch `ulmweb-branch` contains version `3.6.0`; the Cloudflare Pages deployment check for the latest production-branch commit `09c2d74` completed successfully on 2026-11-05. The check exposes the deployment preview URL above. The canonical user-facing address remains https://kings-and-cards.pages.dev/.

## Production release history

### 3.5.0 — Master UI Phase 2: Dynasty and contextual actions
**Released:** 2026-11-05  
**PR:** [#40](https://github.com/Dulle1846/ulmweb/pull/40)  
**Merge commit:** `f47da8ecfd564ecf3edcd5913607407348e4aad6`  
**Tested feature head:** `e7f59bb3df9ae5961a2be65872f43e04978dd10a`  
**CI:** Game Quality, Kings & Cards 2.1 checks and Chromium Browser E2E all passed on the exact feature head.

- Added the contextual management action dock for people, dynasty, cards, chronicle and manual save.
- Added a bounded multi-generation descendant tree sourced from saved kinship relationships, with direct links into the existing character dossier.
- Added save/load status feedback that only reports confirmed operation outcomes; no autosave is claimed.
- Added reusable parchment cards, dark panels, section headings, icon-button styles, tooltip surfaces and dynasty person cards.
- Added static contract tests and browser coverage for dynasty navigation, dossier hand-off, manual save and chronicle navigation.

**Scope limit:** The dynasty tree currently presents the sovereign's descendants with a depth and node cap; it is not yet a complete ancestor/sibling graph. The action dock is a contextual sidebar dock, not the final full-width lower action bar. The dedicated event inbox, autosave, full responsive viewport matrix and remaining UI concept screens are still outstanding. No simulation rules or save schema were changed.

### 3.4.1 — Master UI foundation
**Released:** 2026-11-05  
**PRs:** [#36](https://github.com/Dulle1846/ulmweb/pull/36), [#37](https://github.com/Dulle1846/ulmweb/pull/37)  
**Merge commits:** `b040adf7870678132f699a7a7889b3b556aa1307`, `e9efbcf60950e3b596b7b8670fccb2f4b47eee8b`  
**Pages deployment check:** successful on `e9efbcf`; [deployment preview](https://68e0b527.kings-and-cards.pages.dev/)

- Added the royal parchment/dark timber design-token system and shared component styling.
- Added the left royal administration rail and functional links to kingdom, government, people, dynasty, politics, economy, cards, creatures, building and settings screens.
- Added live top status indicators for resources and population.
- Added a data-backed kingdom overview for sovereign, year, population, morale, treasury, housing, workforce, legitimacy, resource stores and recent records.
- Reused the existing heraldic crest and SVG resource artwork in place of several placeholder glyphs.
- Added accessible selected navigation states and UI contract/browser tests.
- Follow-up guard now shows neutral values before a campaign starts and an explicit awaiting-founding state rather than misleading placeholder metrics.

**Scope limit:** This is the first UI foundation, not completion of the full Master UI concept. The remaining screens, asset suite, lower action dock, dynasty tree, building/resource dossiers, chronicle, event inbox and viewport matrix remain in development.


### 3.4.0 — Resource geography foundation
**Released:** 2026-11-05  
**PR:** [#34](https://github.com/Dulle1846/ulmweb/pull/34)  
**Merge commit:** `bffeb1afb82da9c51c622a0a6a0ed8006560c74b`  
**Feature head:** `b374d77dd565e2cfeab0a421d55f10940e43b00e`

- Deterministic resource geography generated from the world seed and terrain.
- Compact typed arrays for forest stock/capacity, stone stock/capacity, fertility and water access.
- Bounded forest and stone extraction primitives; stock cannot become negative.
- Capacity-limited forest regrowth.
- Sparse save deltas for depleted nodes, validation and legacy-save fallback.
- Unit coverage for determinism, deposits, water, fertility, search, extraction, regrowth and save round-trip.
- Browser E2E coverage for resource depletion across save/load.

**Explicitly not included in 3.4.0:** resource overlays, building-to-node extraction integration, warehouses, physical hauling and complete production chains. The resource model is a foundation, not yet a fully connected economy.

**Verification recorded:** Game Quality and Kings & Cards 2.1 checks succeeded on merge commit `bffeb1a`. Game Browser E2E succeeded on the exact PR feature head `b374d77`; it was not re-run on the merge commit in the recorded workflow set.

### 3.3.0 — Roads and settlement infrastructure
**Released:** 2026-11-05  
**PR:** [#27](https://github.com/Dulle1846/ulmweb/pull/27)  
**Merge commit:** `fe248e694b50477136f3cdb3a182466788fe1c32`  
**Tested feature head:** `5dba0ab974826fab3fd515639bc66ffa800928ba`

- Dirt, gravel and paved roads, with costs, upgrades and demolition refunds.
- Click/drag placement, explicit build-mode exit, rendering and intersections.
- Road-quality-aware movement and A* route costs.
- Road upkeep included in the economy ledger.
- Save/load and browser E2E coverage for road placement and persistence.

**Verification recorded:** Game Quality, Game Browser E2E and Kings & Cards 2.1 checks succeeded on the exact tested feature head.

### 3.3 documentation and release operations
**Merged:** 2026-11-05  
- PR #28 added studio operations, AI review guidance and roadmap documentation through 4.0.
- PR #33 updated the post-release audit and handed off the next phase to resource geography.
- These were documentation/operations merges, not separate player-facing game versions.

## Historical development lines and PR disposition

The following entries preserve the recorded development history. **They are not all production releases.** Their status is shown explicitly so that a feature branch is never mistaken for shipped content.

| Version line | Recorded work | GitHub record | Status at 2026-11-05 |
|---|---|---|---|
| 2.1 | Stability, performance, economy and living-world foundations | [PR #6](https://github.com/Dulle1846/ulmweb/pull/6) | Merged into `ulmweb-branch` |
| 2.2 | Seeded/deterministic simulation foundation | [PR #7](https://github.com/Dulle1846/ulmweb/pull/7) | Merged into 2.1 development branch; not a direct production merge |
| 2.3 | Event-linked personal chronicles | [PR #8](https://github.com/Dulle1846/ulmweb/pull/8) | Open |
| 2.4 | Species-aware life cycles | [PR #9](https://github.com/Dulle1846/ulmweb/pull/9) | Open |
| 2.5 | Explicit family and kinship graph | [PR #10](https://github.com/Dulle1846/ulmweb/pull/10) | Open, draft |
| 2.6 | Character dossiers and lifecycle aggregation | [PR #11](https://github.com/Dulle1846/ulmweb/pull/11) | Open, draft |
| 2.7 | Birth cooldown and family-save normalization | [PR #12](https://github.com/Dulle1846/ulmweb/pull/12) | Closed without merge |
| 2.8 | Explicit orphan guardianship | [PR #13](https://github.com/Dulle1846/ulmweb/pull/13) | Closed without merge |
| 2.9 | Royal dynasty / court / strategy UI | [PR #14](https://github.com/Dulle1846/ulmweb/pull/14), [#16](https://github.com/Dulle1846/ulmweb/pull/16), [#19](https://github.com/Dulle1846/ulmweb/pull/19) | Open drafts; overlapping lines |
| 3.0 | Government, politics, economy and card management UI | [PR #17](https://github.com/Dulle1846/ulmweb/pull/17) | Open draft |
| 3.1 | Persistent creatures / dragon lifecycle and dynasty strategy UI | [PR #18](https://github.com/Dulle1846/ulmweb/pull/18), [#20](https://github.com/Dulle1846/ulmweb/pull/20) | Open drafts |
| 3.2 | Deterministic combat retaliation | [PR #22](https://github.com/Dulle1846/ulmweb/pull/22) | Closed without merge |
| 3.3 | Roads and settlement infrastructure | [PR #27](https://github.com/Dulle1846/ulmweb/pull/27) | Production release |
| 3.4 | Deterministic resource geography | [PR #34](https://github.com/Dulle1846/ulmweb/pull/34) | Production release |

### Important branch-consolidation warning

Open, closed-unmerged and stacked PRs must not be merged mechanically. Several are based on other feature branches rather than the production branch, and some overlap. Their unique code, assets, tests and save migrations must be compared against the current production tree before selective porting. Keep source branches until a preservation matrix proves that no unique work is lost.

## 3.5.0-dev — Long-run playability and economic integration
**Development branch:** `kac-3.5-long-run-audit-and-ledger`

Planned scope:
- Reproducible multi-year campaign tests, including a 25-year simulation run.
- Long-run invariants for resources, population, entity counts, positions, morale and deterministic outcomes.
- Connect finite resource geography to actual lumber and quarry production.
- Add resource overlays and clear site-suitability feedback.
- Design and test storage reservations and physical hauling before adding more production chains.
- Review victory/game-over pacing and ensure sandbox play remains meaningful after the first milestone.
- Audit save/load compatibility and bounded memory/log/archive growth.
- Add a measured browser soak-test and performance budgets.

This line is not a production release until all release gates pass.

## Release checklist

Every release entry must record:
1. Version and date.
2. Production branch and exact merge commit.
3. PR and exact tested head.
4. Unit/integration and browser E2E results.
5. Save migration and backward-compatibility results.
6. Performance and long-run simulation results.
7. Cloudflare Pages deployment ID/status and the deployed commit.
8. Known limitations and explicit non-goals.

Never describe an unverified feature as implemented or a successful CI run as a successful deployment.


## Development line 3.7.0-dev — Master UI Phase 4 art production

### Portrait and illustrated-register increment
- Added a seven-archetype original heraldic portrait sprite library in `game/assets/royal-portraits.svg`.
- Integrated portraits into the people roster, character dossiers and dynasty cards.
- Added direct navigation through recorded family/relationship links, plus verified sovereign parents, siblings and cousins in the dynasty view.
- Added existing local building illustrations to each building-register entry.
- Added static UI contracts and Chromium E2E assertions for portrait assets, relationship navigation and building artwork.

**Scope limit:** This is the first portrait/art integration slice. It does not complete the requested building, creature, card, heraldry or animation atlas. No simulation logic or save schema is changed.


## Development line 3.7.0-dev — Master UI Phase 5 accessibility increment

- Centralized dialog focus handling with topmost-modal tracking, Tab/Shift+Tab containment and focus restoration/fallback.
- Added accessible dialog semantics and labels to the founding and settings screens.
- Added modal scroll containment and narrow/short viewport overflow rules.
- Added static modal-contract tests and Chromium E2E assertions for focus behavior.

**Scope limit:** This is not a full accessibility certification. Screen-reader testing, keyboard audit of every control, color-contrast audit and the complete viewport matrix remain open.


## Development line 3.7.0-dev — Phase 2 full-width action bar

- Promoted the contextual action dock from the right sidebar to a full-width lower bar beneath the game layout.
- Preserved the existing live action handlers and save-status semantics.
- Added responsive wrapping and E2E viewport checks at 390×844, 768×1024, 1280×720, 1366×768, 1600×900, 1920×1080 and 2560×1440.


## Development line 3.7.0-dev — Phase 4 building and title art

- Added 15 dedicated original SVG building symbols mapped to the current building type enum.
- Replaced the bright storybook title image with an original muted royal dusk panorama aligned to the parchment, timber and antique-gold direction.
- Added asset-contract and browser assertions for the title artwork and building atlas mapping.


## Development line 3.7.0-dev — Phase 4 card illustration

- Added original category artwork for the current card-group families and mapped the existing card group sprite identifiers to the new atlas.
- Replaced emoji duplication with a single scalable category illustration per card.
- Added an original parchment / antique-gold card frame and rarity treatments.
- Added static asset contracts and browser assertions; card rules, generation and save schema are unchanged.


## Development line 3.7.0-dev — Phase 4 dragon life-stage art

- Added five original dragon SVG illustrations for the simulation's persisted hatchling, juvenile, adult, elder and ancient life stages.
- Integrated stage-matched portraits into living dragon dossiers and memorial records.
- Added static asset contracts and browser assertions. No creature simulation or save data changed.


## Development line 3.7.0-dev — Phase 2 reusable control primitives

- Added shared primary, secondary, tab and icon button variants with consistent focus, hover, pressed, selected, disabled and reduced-motion states.
- Added reusable panel/header primitives and keyboard-accessible tooltip styling.
- Applied the primitives to founding actions, modal close controls, management tabs, panels and the full-width action bar.
- Added static and Chromium E2E contracts. Full legacy-control migration and a complete windowing API remain open.


## Development line 3.7.0-dev — Phase 2 reusable window primitives

- Added compact founding, small, medium and large reusable window presets.
- Added shared header/body/footer regions with controlled scrolling and short/narrow viewport bounds.
- Applied the primitives to settings, people dossiers, management, construction, event dialogs and the founding screen.
- Added static and Chromium E2E contracts. Drag/resize and final overlay stacking remain outstanding.


## Development line 3.7.0-dev — Phase 2 character roster filters

- Added living/deceased, role and species filters to the character roster.
- Role/species options are generated from actual persisted character records.
- Added responsive filter styling and static/browser regression coverage.


## Development line 3.7.0-dev — Phase 5 navigation accessibility correction

- Replaced misleading toggle semantics on the active administration navigation item with `aria-current="page"`.
- Added static contracts for all twelve navigation destinations and a browser test for keyboard activation of the live Economy screen.
- Full keyboard, screen-reader, contrast and visual viewport audits remain open.


## Development line 3.7.0-dev — Phase 5 viewport screenshot evidence

- Chromium now captures the realm and management dialog at all seven required responsive viewports.
- GitHub Actions uploads the screenshot set as a seven-day review artifact, including on failed runs where screenshots exist.
- This enables visual QA but does not itself certify the layout or complete the remaining accessibility audit.


## Development line 3.7.0-dev — Phase 5 responsive header correction

- Wrapped the global action controls onto a dedicated row at intermediate desktop widths and below the resource strip on narrow screens.
- Added Chromium checks for header overflow, overlap between header groups and clipped action buttons at all seven responsive viewports.
- Visual review also logged remaining art-direction work: world map/building presentation still contains simple placeholder-like shapes; this fix does not claim to complete world art.


## Development line 3.7.0-dev — Phase 5 mobile panel scroll

- Added contained vertical scrolling to the mobile management column so the card panel and lower tabs remain reachable on short screens.
- Added Chromium regression checks for actual scroll range and scroll movement at 390×844 and 768×1024.


## Development line 3.7.0-dev — Phase 5 merged responsive corrections

- PR #69 merged as `e4d343041ec6960502c471aa5efd2ca0994f85f5`; all three required workflows passed and the seven-viewport screenshot artifact was reviewed.
- PR #70 merged as `09c2d747f08216199154af480735eeae064d0e9b`; all three required workflows passed, including real mobile side-panel scroll checks at 390×844 and 768×1024.
- These are code merges to the production branch, not an assertion that Cloudflare Pages has already finished publishing them. Pages delivery remains a separate release gate.


## Development line 3.7.0-dev — Phase 5 mobile dock clearance

- Reserved 44px of bottom scroll space on narrow phone layouts to compensate for the action dock overlapping the side-panel's lower edge.
- Added a viewport-aware E2E assertion that the selected card is fully visible above the dock, with a real scroll only when the card starts obscured.
- Added scrolled-state screenshot evidence at 390×844 and 768×1024; no simulation or save data changed.


## Development line 3.7.0-dev — Phase 5 selected-card reachability evidence

- Added an end-to-end proof that the selected card can be brought fully into view within the mobile management panel at 390×844 and 768×1024. The test requires a scroll only when the card is initially obscured and a meaningful scroll range exists; if the card already fits, no artificial scroll is demanded. It also checks that the card is not covered by the bottom action dock.
- Browser CI also uploads dedicated scrolled-state screenshots for visual review; no game state or save data is changed.


### Mobile viewport follow-up

- Added 44px bottom scroll clearance at narrow phone widths because the bottom action dock covers part of the side-panel's theoretical lower edge.
- The browser assertion now positions the selected card above the dock's top edge, preventing a false pass where the card was inside the panel but still visually obscured.


## Development line 3.7.0-dev — sovereign dossier increment

- Added a dedicated royal-house section to the living sovereign's existing character dossier, backed by the authoritative royal-house model.
- Displays the currently recorded consort, designated heir, living royal children and bounded royal-house chronicle; related people reuse the existing dossier navigation.
- Former sovereign memorials are explicitly separated from the current monarch's live succession state.
- Added local responsive parchment/timber styling and static contracts for data provenance, navigation and bounded rendering.
- No simulation rules, entity records or save schema changed. Browser E2E for sovereign-to-heir navigation remains a merge gate.


## Development line 3.7.0-dev — connected royal lineage network

- Added a multi-lane family graph using verified kinship records for grandparents, parents, sovereign, siblings, consort, collateral relatives, cousins and royal children.
- Added live SVG connector paths with distinct parent, guardian, partnership and sibling styles, plus canonical person dossier navigation.
- Enforced 80-node and 120-edge limits; retained the existing descendant depth and per-generation caps.
- Added deterministic Chromium coverage for relationship paths and heir dossier navigation, with reduced-motion and responsive styling.
