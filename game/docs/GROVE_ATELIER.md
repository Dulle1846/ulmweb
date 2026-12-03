# Grove Atelier

The Grove Atelier is the living-tree portrait inside **FORESTS**. It grows a
deterministic specimen from a seed, the realm's ecology and the owner's
hand-drawn tree sheets, animates it on a canvas, and lets the player plant real
cuttings through the existing tree register.

## Artwork

All runtime art is checked into `assets/grove/`. Nothing loads from Dropbox or
another host. The shared Dropbox folder contains three files —
`trees.aseprite`, `endless wind.aseprite` and `nature-free-sample.zip`; it holds
no additional art beyond the sheets already owned and checked in here, so the
new work composes those layers rather than importing a second pack.

| Source | In the game |
| --- | --- |
| `trees.aseprite` — seven hand-drawn trees with separate Shadow, Trunk & Branches and Leaves layers | Eight-frame heirloom strips for oak, birch, rowan, elm, lime, maple and willow. The leaves are sampled into authored leaf patches; a narrow slice of the trunk becomes bark texture; the separate shadow still grounds the generated tree. |
| `endless wind.aseprite` — 30°, 45° and 65° views with the same layer split | The Endless Crown heirloom sheet. |
| `nature-free-sample.zip` | Seasonal wind strips and ground cover from **Nature Free Sample** by mmorwynn. The pack permits commercial and non-commercial use; the files are not redistributed as an asset pack. The Atelier footer credits the artist. |

Seasonal recolouring happens on the canvas. Heirloom sheets keep their authored
light and shade and receive a colour wash over the same alpha silhouette.

## Generation

`grove-generator.js` is pure: no DOM, no image loading, no random stream that
changes between calls. The same seed, species, season, age, form and wind always
produce the same specimen, code and graft plan.

- **Lineage.** A seed becomes a seven-character base-36 code plus a five-letter
  species suffix. Pasting a full code restores both seed and species.
- **Facts.** Species, age stage, height, crown, girth, leaf density, timber,
  goods, understory and narrative are derived from the shared forest ecology.
- **Grown topology.** The hero is a recursive tree grown from the saved seed,
  not an authored silhouette with decoration around it. A tapered trunk rises
  with a slight deterministic bend; laterals leave the trunk nodes at
  species-appropriate angles and fork recursively into twigs. Broadleaf, airy,
  scrub, vase, conifer, palm, bamboo, banyan and weeping habits change angle,
  taper, gravity droop, crown spread and terminal fans. The topology is built
  once, frozen into the deterministic specimen and cached; no branch is searched
  or regrown per frame. Two seeds of one species differ in both skeleton and
  crown, and branch depth, height, crown width and leaf sites grow with age. The
  canonical summer frame fixes the topology, so changing season re-anchors the
  same tree to the sheet's seasonal pivot instead of redrawing its skeleton.
- **Authored foliage on grown wood.** Every leaf cluster is an alpha-trimmed
  cell cut from the owner's authored canopy. One pre-masked copy of the authored
  strip gives each cell a feathered oval alpha edge plus a transparent
  two-pixel source border on all eight wind frames, so the stage draws a
  hand-drawn clump rather than a rectangular tile and still keeps the authored
  animation. The proof samples that masked strip's alpha at a patch edge and
  centre instead of trusting the screenshot alone. The cells keep their hand-drawn light and shade and
  follow the authored eight-frame wind loop. A narrow bark pattern
  sampled from the authored trunk base dresses the generated wood, so winter
  still carries the artist's grain. No flat vector leaf replaces the sheets.
- **Conifer source resolution.** An heirloom silhouette is a broadleaf crown,
  so a conifer that still names one (an old save or a rapid species change)
  resolves to its own authored pine or spruce sheet. The Atelier control is
  updated to that resolved source, and no oak leaf is placed on a pine
  skeleton.
- **Grafts and scaffold.** A mature or ancient broadleaf borrows one or two
  side crowns from the other owned heirloom sheets. The plan is deterministic
  and carries the donor's real dimensions and pivot. The donor crown is scaled,
  mirrored, tinted for the season and animated independently, then carried by a
  generated, tapered limb that starts inside the generated trunk and forks once
  at its outer third. Every graft limb is two-tier topology (main reach plus two
  forks), not a single connector line. The generator also lays a small
  deterministic root flare in source-frame space; it is drawn behind the trunk
  and scales and sways with the sheet. A graft limb is withheld until its donor
  canopy has decoded, so a failed image never leaves a bare line in leaf. Graft
  canopies and their carriers compose with the grown crown rather than replacing
  it.
- **Companions.** After the hero is usable, the Atelier generates a shoulder
  tree and a sapling from the same seed. They are complete generated specimens
  with their own codes, not copies of the hero, and load behind the opening so
  the low-end open path stays small. `GROVE_COMPANION_COUNT` derives their
  placement slots, generation loop and loader cap. Companions use a smaller
  topology budget than the hero so three grown trees cannot multiply the
  per-frame cost.
- **Winter.** A winter broadleaf keeps its generated trunk and branches, loses
  its leaf clusters and receives snow ridges and tips on the wood itself.
  Evergreen conifers keep needle clusters. Grafts are skipped because there is
  no borrowed canopy.

## Animation and bounds

The host element owns the only clock.

- The main portrait redraws at most about 15 frames per second; the three
  studies at about 3.5.
- A specimen uses the authored eight-frame wind loop, a connected parent/child
  branch sway hierarchy, independent leaf-cluster flutter, graft sway and
  companion sway. Spring sparsens the clusters into buds, summer carries full
  mass, autumn tints and drops leaves, winter lays snow on the bare topology.
  The scene adds bounded clouds, birds, particles, blossoms, grass and snow from
  the seed.
- `IntersectionObserver` stops the clock off-screen, `visibilitychange` stops
  it in a hidden tab, and reduced-motion shows one still frame per change.
- Deferred work is staged: ground at 180 ms, studies at 400 ms, graft sheets at
  900 ms and companions at 1100 ms. None of it is on the first-paint path.
- Two graft canopies and `GROVE_COMPANION_COUNT` companions are the hard cap.
  Companion placement, scale, opacity and phase are derived from that one count
  in the shared catalog data, not repeated in the renderer. Hero topology is
  capped at 140 segments/160 clusters; companions and studies carry smaller
  budgets. Tints and decoded images/patches use small LRUs.
- Slider input is debounced by 70 ms, so a drag settles on one rebuild and one
  sheet decode rather than one per pointer event. The visible ledger refreshes
  once when the realm year changes, never per frame or per tick.

The 4x-throttled Chromium proof opens the Atelier both while the sixty Forest
Atlas cards are still mounting and after they settle, on desktop and at 390 px.
It asserts a **1200 ms** open bound and a **600 ms** longest-task bound, verifies
that the graft and companion images actually decoded, checks the exposed grown
topology (branch count, cluster count and stable hash), records the separate
age-420 screenshot topology, measures a forced ancient-tree frame, paints two
seeds of one species and verifies their canvases differ while the same seed
repaints identically, checks that an heirloom-named conifer resolves to its
authored pine sheet and keeps masked needles in winter, checks the masked
strip's edge alpha, checks the authored leaf patches and bark texture, captures fresh
spring/summer/autumn/winter screenshots, checks the seasonal tint by pixel
colour, plants through the real register, advances the realm year and checks
the visible ledger ages in place, verifies the named Explore row survives a
panel rebuild, moves the parcel focus into both the tree and ecotone registers,
and reopens the exact specimen from Explore in the Atelier. Current shipped
measurements are 0.40–0.57 s for the four opens, with the slowest longest task
at 173 ms and the forced ancient frame at 13 ms against the 600 ms bound.

## Living grove ledger

Planting is still the existing `plantTreesAt()` action: it spends gold and food,
adds real stock to the shared forest tile and writes the normal tree-vegetation
history. On success the Atelier also records a named specimen in the same
tree-vegetation model:

- bounded to **36** specimens; the oldest is trimmed when the cap is reached;
- stores seed, displayed code, name, species, form, silhouette, source, planting
  coordinates and planting year;
- grows older with the realm year (`ageYears = currentYear - plantedYear + 6`);
- survives the existing save/restore path and is optional for old saves;
- appears in **YOUR LIVING GROVE**, where **STUDY** brings that exact seed and
  species back into the portrait at its current age.

The ledger is metadata beside the real tree register, not a second forest
simulation. It never changes stock, growth or the annual tree-vegetation pass.
The same named rows are shown in Explore → Woodland, so the planting is visible
outside the Atelier without a second data source. Each named row has two
actions: **LOCATE** moves the shared survey focus to that exact parcel and
refreshes the transition, density, tree and geology readings together, while
**STUDY** reopens that seed and species in the Atelier at its current age. A
deliberate parcel focus survives the staged geology scan; stepping PREV/NEXT
returns to the generated seam list.

## Verification

```sh
cd game
node --test tests/grove-generator.test.js tests/systems/tree-vegetation.test.js
npm run test:grove-atelier
npm test
```

The browser proof writes `artifacts/grove-atelier/grove-atelier.json` and the
desktop/mobile stage and panel screenshots. The standard `npm run test:e2e`
entry runs this proof together with the gameplay smoke test; the Pages deploy
workflow depends on that same suite.

Known limits: the trunk, boughs, twigs and leaf sites are generated, while leaf
pixels and bark grain are composited from the owner's authored sheets; this is
not a bone-by-bone vascular simulation, and graft canopies remain complete
borrowed donor sheets carried by generated limbs. A ledger's age is updated
from the campaign year when the visible ledger refreshes rather than by an
extra per-tree tick; the 60-year soak remains a nightly or explicit release
check.
