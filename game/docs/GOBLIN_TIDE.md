# The Goblin Tide — procedural migration as a living world system

**Version:** 3.114.0 · **Save schema:** 16 · **Domain:** `state.goblinTide`

The tide is a saved ecological and cultural simulation, not a background
animation. Three peoples cross the same terrain, herds, fields and settlements
the rest of the realm uses. The map layer is a bounded reading of that model;
closing the panel or leaving the area does not stop the road.

## The three peoples

| People | Country | Temperament | Gift | Demand | Taboo |
|---|---|---|---|---|---|
| **Mossfang** | forest, dense forest, taiga, meadow | wary | amber | resin, hazel, old antler | iron |
| **Ashgrin** | desert, beach, rock, grass | bold | obsidian | charcoal, iron, a promise not to burn their road | deep water |
| **Reedcackle** | swamp, beach, forest, meadow | curious | salt | fish, reed, clean water | fire in the nest |

Each tribe carries forage, speed and aggression values, its own greeting and
camp cue, and a line of cultural memory. Regard, fear, gifts and grudges survive
the wave; the next generation arrives with that history.

## A band is an aggregate, not an entity cloud

The Reddit reference shows thousands of moving bodies. This implementation
deliberately does **not** create one entity per goblin. A band stores:

- population, initial population, warriors, foragers, scouts, young and elders;
- hunger, fear, cohesion, morale, fatigue and pace;
- route (`2–12` waypoints), route index and progress, previous position, heading;
- a bounded trail (`≤ 14` breadcrumbs), camp days, tribute days and end days;
- looted food and gold, raids, forage count, births and deaths;
- a bounded memory (`≤ 8` entries) and the last event sentence.

The renderer draws at most `24` figures per band from that aggregate, plus a
painted totem banner, a trampled patch and, at review zoom, a name label. At the
simulation limit of six bands that is `144` little silhouettes, not thousands.
The model itself is capped at `420` mouths per band.

## The route

`planMigrationRoute()` is pure and deterministic from the tide seed and the
band serial. It chooses a remembered edge tile and a far destination with good
habitat, then plans a bounded four-neighbour A* road across the real map. A
direct line-of-sight road is used when it is already clear, so the common case
is cheap; otherwise A* searches the corridor and visits each tile at most once.
Every sampled half-tile must pass the same height field the map draws:

- water below the sea line is impassable, including diagonal corner cuts;
- building footprints are avoided as real obstacles, not painted suggestions;
- the same tribe's recent battlefield is avoided within ten tiles;
- guidance marks the capital itself as avoided ground and fails without
  charging if no legal road exists;
- a `ford` label is derived from at least two actually water-adjacent, low
  neighbours, never from a waypoint's index.

A first contact prefers an explored frontier tile, so the player can actually
see the band on their own map; an unexplored map still receives a band. The
route score still reads preferred biomes, aversions, rock, snow, wetland,
moisture and freeboard when choosing the destination. `goblinHabitatScore()`
stays a pure terrain reading; `goblinRouteScore()` adds the endpoint settlement
penalties. The planner's constraint context, not a separately scored bend, owns
the actual path.

## Daily pass — bounded to six bands

`updateGoblinTide()` runs once per day from the realm phase, after the economy
and garrison have settled. It:

1. raises pressure from active mouths, herd condition and years since contact;
2. rolls at most one new band (spring/autumn, pressure-gated, six-band cap);
3. updates all six bands at the cap (one bounded pass each):
   - hunger rises with population and winter;
   - foragers read up to two nearby farms and two nearby herds;
   - a hungry band consumes a real `field.growth`; a fed band grazes the herd
     line and leaves the realm's crops alone;
   - a farm's real `field.growth` is consumed, not a scripted number;
   - a herd's real `population` and `huntingPressure` change;
   - the band moves toward its next waypoint using season, weather, fatigue
     and hunger as speed factors;
   - every seventh day, on high fatigue or on a seeded roll, it camps, rests,
     leaves a camp scar and remembers the place;
   - a nearby settlement is raided only while the band is hungry and the
     garrison is weaker than the band; the raid takes real food and gold,
     damages the building, lowers realm morale, records a scar and a history
     entry;
   - births, hunger deaths and a broken band are derived from the same state;
4. removes bands that have finished settling or broken.

The pass never loops over the whole map, never uses the shared RNG, and never
creates an unbounded list. Ecological change (forage) happens on the daily
cadence, not per frame.

A route is a bounded four-neighbour land path from the explored frontier to a
remembered destination, sampled into at most twelve waypoints. Every leg is
sampled against the same height field the map uses, including corner-cutting
diagonals, so a band cannot chord across a lake. A `ford` waypoint is labelled
only where two or more of its neighbours are actually water and the ground is
low, never by its position in the list.

## Annual pass

`updateGoblinTideYear()` ages scars (removed after 80 years), lets fear decay,
lets positive regard cool by one point and runs one seasonal spawn roll. The
annual task records its result on the maintenance object. There is no second
map or hidden per-wave record.

## Player exchanges

All four actions spend or move real resources and return a real result:

| Action | Cost | Effect |
|---|---|---|
| **Tribute** | 10 food, 3 gold | 12-day truce, camp, hunger and fear fall, regard +9, gifts +1 |
| **Guide** | 8 gold | a new route is planned away from the capital; regard +6 |
| **Drive off** | 2 food + a real garrison | power versus warriors/fear; success breaks the band, returns a little gold, regard −18 and fear +15; failure loses morale, and the surviving band takes a nearby store, damages it and leaves a raid scar |
| **Barter** | 5 food, regard ≥ 20 | +7 gold, regard +3, camp, hunger falls |

One band can be approached once per calendar day, across all four actions, and
the window is saved on the band. A settling or broken camp cannot be bought back
into motion. The panel disables an action when the realm cannot pay, the
garrison is absent, regard is too low, a tribute is already in force, the band
has already been approached today, or the camp is settling. A settling band
also stops raiding in the daily simulation; it is busy becoming a camp, not
emptying the realm. Every result is toasted and the panel is rebuilt from the
saved model.

## Scars and memory

Scars are bounded to `96` marks: `camp`, `field`, `raid`, `battle` and `settle`.
They carry a position, intensity, year, age and (for battle marks) the tribe
that lost there. The renderer fades them over eighty years. A recent battlefield
is not only paint: `goblinRouteScore()` makes the same tribe avoid ground
within ten tiles for twenty-five years, and a band foraging there gains less.
Old `settle`/`camp` ground is the opposite: within three tiles it adds real
forage from old gardens, and the same tribe reads it as good country when the
next route is planned. History is bounded to `48` entries; tribe memory to `8`;
band memory to `8`. A save round-trip preserves all of them.

## Map layer

`js/presentation/rendering/goblin-tide-render.js` draws, below particles:

- the saved breadcrumb trail as a broad, faded trampled line through explored
  tiles only, under the planned dashed road;
- shallow ford strokes at the route's remembered crossing, painted over the
  existing shoreline rather than replacing the landscape tile;
- up to 24 small figures per band, laid out from the aggregate with stable
  hashes so the cluster does not jitter;
- a camp ring with tents and a warm fire at night;
- scars: ash rings, stripped field edges, raid scratches and broken lines;
- a painted totem banner and a name/population label above zoom `0.9`.

The layer is viewport-culled and reads `state.explored`; it mutates nothing.
`goblinTideDrawCountForTest()` exposes the bounded counts for the render audit.

## Audio

`js/core/forest-ambience.js` remains the only scheduler. The game loop samples
a tide scene every 1.8 seconds next to the forest sample:

- proximity to the camera and band size produce an intensity `0–1`;
- a low sine drone is one oscillator and one gain, rebuilt only when the scene
  bucket changes;
- near a band, some cue turns become a low drum, a bone clack and a three-note
  horn/reed motif; each tribe has its own interval shape and a settling band
  bends the phrase upward;
- with no wood around, the drone is the entire bed, so the road remains
  audible;
- an empty road returns intensity `0` and the scheduler goes quiet again.

The MIGRATIONS deck has a **preview** button that plays even when the ambience
toggle is off. It is a real user gesture, so the browser may resume its audio
context.

## Save contract

Schema 16 adds `goblinTide`. The serializer writes version, seed, day, tick,
waves, tribes, scars, history, stats, pressure, last spawn year and the seed
flag. The validator rejects malformed waves, routes, trail points, memory
entries, tribe lists, scars and history before restore; a `null` nested record
is rejected instead of reaching the panel. Restore clamps every number, scar
coordinate and counter, normalises memory/history/trail entries, and rebuilds
the three tribe rows from authored data, so a hand-edited save cannot invent a
fourth people or an unbounded list. A legacy schema-15 save migrates to `null`,
which means a quiet road; the first seasonal pass seeds it normally.

## Verification

- `tests/systems/goblin-tide.test.js` — route determinism and passability,
  dry-land legs and a real lake crossing, action window and settling lock,
  aggregate composition, real herd/field/store mutation, tribute/guide/barter,
  garrison success, exact save round-trip, nested-record rejection, schema 16
  migration and audio scene.
- Full `npm test` covers the save pipeline, schema assertions and syntax.
- The deterministic 25-year campaign runs the tide through the real simulation
  every day; the final state remains green and bounded.
- The browser reference checks the new tab, panel and map layer at desktop and
  portrait widths:

  ```sh
  cd game
  npm run test:goblin-tide
  ```

  It founds a real realm, runs the daily tide pass, opens MIGRATIONS through the
  top-bar command, presses tribute, verifies the spent stores and truce, and
  writes `artifacts/goblin-tide/` with desktop, mobile and map references.

## Limits

| Limit | Value |
|---|---|
| Active bands | 6 |
| Band population | 420 |
| Waypoints | 12 |
| Trail points | 14 |
| Scars | 96 |
| History entries | 48 |
| Band memory | 8 |
| Tribe memory | 8 |
| Bands updated per day | 6 |
| Sounds per tide cue | 7 short voices |
| Render figures | 24 per band, 144 total at the cap |
