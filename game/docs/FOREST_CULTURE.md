# Forest Culture, Religion, Society and Knowledge · 1.2.23.1.181–210

**Status:** implemented, wired and checked live as a player run (v3.80.1)
**Data model:** `js/world/forest-culture.js`
**Runtime:** `js/systems/forest-culture.js`
**Grove protection:** `js/world/sacred-groves.js` (read by harvest, hunting and fire watch)
**Browser reference:** `npm run test:forest-industry-ui`

The thirty points are **one culture layer over the existing forest**, not a
second economy, currency or population simulator. Every regional forest type
has its own culture. The profiles are derived deterministically from the sixty
existing `REGIONAL_FOREST_TYPES`: the same world, the same region and the same
type always produce the same spirit, the same sacred tree, the same work
technique, the same taboo, the same names and the same song. Old saves load
unchanged; all new fields sit additively under
`state.economy.productionChains.forestCulture` and are normalised on first
access. Since **schema v2** annual festivals, offerings, grove vitality,
initiates, apprentices, hermit visits, school years, remedies and the natural
philosophy doctrine are added.

## Deepening 3.80.0

The thirty points are not a list of switches. They form an annual course:

- **The grove lives.** Every grove has a regional trait (`refuge`, `mast`,
  `spring`), vitality, age and a care state. `TEND GROVE` costs 2 food and
  restores 8 vitality and 6 devotion; a year without care costs 1 vitality.
  Vitality flows into forage, hunting, field, pasture and medicine. The grove
  stays a real, protected forest tile.
- **The year has three festivals.** Spring, woodcut and harvest have their own
  seasons, costs and effects. Each festival is available once per year and is
  kept in the culture ledger as its own annual entry. The forest calendar shows
  blossom, hunting and felling windows and changes the existing gathering,
  hunting and wood factors.
- **Three gifts, three effects.** Honey, herbs and mushrooms come from the real
  forest warehouse. Honey raises favour, devotion and morale; herbs fill the
  clinic's medicine store; mushrooms raise morale and research. One gift per
  season, and the regional preference gives a small bonus.
- **Six kinds of knowledge.** `COLLECT WOODLORE` stores fairy tale, legend, work
  song, omen, custom and herb note. The archive is capped at 60 entries; each
  kind has its own label in the Atlas.
- **Hermit, school, remedies.** A deep-forest shrine houses a hermit and
  supplies one regional omen per year. The forest school (3 food, 6 gold) trains
  two apprentices and raises research, favour and the knowledge factor.
  Herbalist healers brew seasonal remedies with herb lore and fill the real
  medicine store.
- **Natural philosophy as doctrine.** The final technology unlocks a doctrine
  chosen once a year: `balance`, `refuge` or `provision`. Each trades real
  forage, hunting, field, wood and charcoal factors against one another.
- **Initiation and teaching.** The hunting rite creates two named initiates per
  year (cap 24) who strengthen the hunting factor; the forest school creates two
  apprentices per year who strengthen the knowledge factor.

## The player path

1. **Read the home forest.** The Forest Atlas shows culture profile, spirit,
   sacred tree, taboo, work technique, hunting rule, philosophy, paths, festival
   and calendar. The profile comes from the real stand at the shrine, not from a
   general table.
2. **Dedicate a grove.** A finished shrine next to living forest allows
   `DEDICATE GROVE` (12 wood, 8 gold). The action chooses a real forest tile,
   saves it as a grove and removes it from every timber cut, every thinning,
   every fire-watch cut and every hunt.
3. **Hold rituals.** Three gifts consume two real gathered forest goods (honey,
   herbs or mushrooms) and have different effects. Three annual festivals
   (spring, woodcut, harvest) have their own seasons and costs. Hunting rite and
   tree wedding are each available once per year; all actions write into
   chronicle, legitimacy and politics.
4. **Tend the grove.** `TEND GROVE` costs 2 food and restores vitality and
   devotion. Trait, vitality, age and care year stand on the grove card;
   vitality changes the real culture factors.
5. **Set the law.** A forester administers the forest law. `BALANCE`, `COMMONS`,
   `HUNTING` or `TIMBER` change the real harvest, hunting, field, pasture and
   wood factors. The law changes at most once per year.
6. **Settle conflicts.** A grove next to timber law, hunting parties or
   commons/charcoal claims create named conflicts. `MEDIATE` costs 6 gold and
   lowers the tension; open conflicts press on every annual balance.
7. **Knowledge and craft.** `COLLECT WOODLORE` stores six kinds of knowledge of
   the home region. Hermit, forest school and remedies are their own actions
   with real costs and effects. The **Woodland** research branch unlocks
   forestry, herb lore, natural astronomy, cartography and natural philosophy;
   the philosophy opens the doctrine choice. After collecting, children can
   receive regional tree and animal names.

## The thirty points

| Point | Implementation | Live consumer |
| --- | --- | --- |
| 181 Forest spirits and tree deities | Each of the 60 types receives its own spirit, sacred tree, taboo, festival and a philosophy; 12 traditions (boreal, temperate, Mediterranean, wet, mountain, coast, savanna, tropical, mangrove, bamboo, laurel, cloud forest) supply the base pattern. | Atlas profile, grove favour, festival, offering |
| 182 Sacred groves | Real tiles under `forestCulture.groves`; central check in `harvestForest`, `harvestForestGameAt`, fire watch and controlled burning. | `DEDICATE GROVE`, grove card, harvest protection |
| 183 Druids and forest priests | `TYPE.SHRINE` is now a real workplace with job `druid`, one slot, learning skill and an entry in the population register. | Shrine, role census, favour, festivals |
| 184 Foresters and forest law | Only a working forester may set the law; timber law, hunting, commons and balance change real factors. | `setForestRights`, Atlas rights, harvest/hunting/field |
| 185 Charcoal burners | Every Forest Works in `charcoal` mode counts as a charcoal community. From the second charcoal clamp the charcoal yield rises in a bounded way. | Role census, `runForestWorks`, charcoal price |
| 186 Woodcutters | Regional work technique and taboo are shown; groves and marked trees are removed from the wood path. | Woodcutter census, grove protection, Atlas |
| 187 Gatherers | The culture forage factor flows into the existing `gatherForestProducts` yield; the calendar names blossom, harvest and hunting. | Gathering, calendar, Atlas |
| 188 Hunters | The hunting rite opens the season; hunting rule and calendar window are shown; the culture hunt factor strengthens the real hunting yield. | `processForestHunt`, `HUNT RITE` |
| 189 Forest farmers | Works near the forest count as forest farmers; the agroforestry factor flows into `ecotoneHarvestFactor` and thereby into the real field harvest. | Fields, role census, pannage |
| 190 Nomadic herders | Stablehands near the forest count as herders; commons and grove raise the mast days in `feedStableFromMast`. | Stables, pannage, role census |
| 191 Hermits and forest monasteries | Deep-forest shrines count as hermitages; a scriptorium in range turns them into a forest monastery with research weight. The hermit gives one regional omen per year. | Role census, research, Atlas, omen |
| 192 Witches and herb women | Healers near the forest count as herb women; their share and herb lore improve the medicine factor. | Health path, role census |
| 193 Regional fairy tales | Each type has its own fairy tale with a moral; `COLLECT WOODLORE` places it in a bounded archive. | Atlas, chronicle, legacy |
| 194 Legends of vanished forests | Each region has its own legend of a lost forest or old tree; it is stored with the fairy tale. | Woodlore archive, legacy |
| 195 Songs and work chants | Each region names a work song with verse and trade reference; the song is collected with the fairy tale and shown in the Atlas. | Woodlore archive, culture favour |
| 196 Forest calendar | Blossom, hunting, felling and rest windows are derived from the regional profile and marked with the current season; the active window changes gathering, hunting and wood factors. | Atlas, gathering, hunting, wood |
| 197 Festivals | Three festivals with their own season, price and effect: spring (8 food, 5 gold), woodcut (5 food, 6 gold) and harvest (9 food, 6 gold). Each is available once per year. | Atlas, politics, chronicle, morale |
| 198 Offerings | Three gifts from the real forest warehouse: honey (favour, devotion, morale), herbs (favour, devotion, medicine) and mushrooms (favour, devotion, morale, research). One gift per season, regional preference gives a bonus. | Atlas, `state.forestGathering`, grove, clinic |
| 199 Taboos against sacred trees | The taboo is part of the profile; the central grove check prevents felling, thinning, fire watch and hunting on the tile. | `harvestForest`, grove card |
| 200 Hunting and initiation rites | `HUNT RITE` costs 4 food, is available once per year, opens hunting with a raised culture factor and creates two named initiates (cap 24). | `processForestHunt`, morale, Atlas, hunting factor |
| 201 Tree weddings | `TREE WEDDING` requires a grove and 10 gold; devotion, favour, legitimacy and clergy rise, once per year. | Atlas, politics, legacy |
| 202 Naming | After a collected fairy tale or song, `forestCultureChildName` deterministically proposes a regional person, tree or animal name; births adopt it. | `createChildFromParents`, woodlore |
| 203 Forest law | Four priorities with real factors; only a forester, only once per year, with political effect. | Atlas, harvest, hunting, field, pannage, wood |
| 204 Commons | `COMMONS` raises field, pasture and forage factor, gives legitimacy and commons votes and is recorded as village community law. | Fields, stables, gathering, politics |
| 205 Use conflicts | Timber law at the grove, hunting against herds, commons against charcoal burners and wood against forest farmers create named, bounded conflicts; mediation costs gold. | Atlas, morale, favour, politics |
| 206 Forest schooling | `HOLD FOREST SCHOOL` costs 3 food and 6 gold, trains two apprentices and raises research, favour and the knowledge factor; foresters, herb women or scholars teach. | Research, role census, Atlas |
| 207 Herb lore | `woodland-herb-lore` is a real technology after forestry and improves forage and medicine. | Research, gathering, health |
| 208 Natural astronomy | `woodland-astronomy` reads the calendar, gives better offerings and is a prerequisite for cartography and philosophy. | Research, calendar, offerings |
| 209 Cartography | `woodland-cartography` raises the grove limit and writes paths and sacred places into the Atlas. | Research, grove limit, Atlas |
| 210 Natural philosophy | `woodland-natural-philosophy` is the final technology after astronomy and cartography; it raises research and legitimacy and unlocks the once-yearly doctrine `balance`, `refuge` or `provision`. | Research, Atlas, politics, culture factors |

## State and limits

```js
state.economy.productionChains.forestCulture = {
  version: 2,
  homeRegion, groves[8], lore[60], conflicts[8], history[24], actions[16],
  favor, rights: { priority, sinceYear },
  festivalYears: { spring, woodcut, harvest }, festivalKind,
  offerings, lastOfferingKey, lastOfferingGood,
  festivals, rites, weddings, initiates, apprentices, teachings,
  hermitYear, schoolYear, remedyKey, doctrine, doctrineYear,
  festivalYear, huntYear, weddingYear, rightsChangedYear,
  lastAnnualYear, lastUpdateSeason, lastUpdateYear, revision
}
```

- **No per-frame cost.** `updateForestCulture()` runs in the daily economy but
  does work only on a year or season change. The annual balance reads roles,
  favour and conflicts once; it scans no tiles and draws no randomness from the
  shared simulation RNG.
- **No second forest.** Groves are coordinates on the existing resource map.
  The check lives in `js/world/sacred-groves.js` and is read by harvest, hunting
  and fire watch. Natural disturbances stay part of the existing succession;
  human interventions are routed around the grove.
- **No new currency.** Favour, devotion and culture factors are derived scalars.
  Offerings and festivals consume existing goods, food and gold.
- **No new building types.** The druid uses the existing shrine; the forester
  the existing forest post; charcoal burners, forest farmers, herders and herb
  women their existing jobs.
- **Bounded UI.** The Atlas shows one profile, one calendar, three festivals,
  three gifts, at most eight groves with a vitality card, four laws, three
  doctrines, hermit/school/remedies, eight conflicts, 60 lore entries and an
  expandable 30-point field guide. The role and knowledge cards are bounded
  counters, not live per-frame scans. Grove ageing runs once per year over at
  most eight groves.
- **Save compatibility.** Missing or damaged culture values are normalised to
  safe defaults; the old economy, forest and population fields stay unchanged.

## Research

| Technology | Cost | Prerequisite | Effect |
| --- | --- | --- | --- |
| Woodland forestry | 22 | – | Forestry practice, somewhat lower build effort and food need |
| Woodland herb lore | 36 | Forestry | Medical culture bonus, better forage |
| Natural astronomy | 52 | Herb lore | Calendar knowledge, research, better offerings |
| Woodland cartography | 70 | Astronomy | Trade, research, two additional groves |
| Natural philosophy | 92 | Astronomy + Cartography | Research, legitimacy, final grove slot |

The technologies appear in the normal research panel and in the new **Woodland**
branch. The final numbers are dynamic (`TECHNOLOGIES.length`), not hard-wired as
"24".

## Verification (v3.80.1)

- `node --test tests/systems/forest-culture.test.js` — 14/14 green: 30 points,
  60 profiles, druid job, grove protection, grove ageing/care, three festivals,
  three gifts, offering/hunting/wedding, law and conflict, six lore kinds,
  hermit/school/remedies/doctrine, research, stable grove home region, save
  normalisation v1→v2 and the season-spanning gift lock.
- Live player run on both production hosts: grove dedication and grove
  protection, care, calendar windows, hermit, six lore kinds, school, remedies,
  hunting initiation, all three festivals and gifts with real costs and locks,
  all three doctrine changes, uncared vitality loss, as well as export/import
  and a v1 culture save; 0 page and console errors.
- `npm test` — full run, see release changelog.
- `npm run test:campaign` — 25 years, `ok: true`, 10,040 ticks.
- `npm run spec:audit` — 1,712/1,712 points, 0 open; section
  `1.2.23.1.181-210` with 30/30.
- `npm run test:forest-industry-ui` — real Chromium reference: profile,
  30 field guide points, grove dedication, protection check, grove care, three
  festival and gift buttons, hermit, forest school, six lore entries, hunting
  rite, tree wedding, forest law and role census; no new page or console
  errors. Screenshots:
  `artifacts/forest-industry-ui/forest-culture.png`,
  `forest-culture-roles.png`, `forest-culture-guide.png`.

## Re-check 3.80.1

The full live run uncovered two state bugs that were fixed and recorded in the
system tests:

- **A gift per season was only a gift per visit.** The ledger remembered only
  the last honoured season. After gifts in spring, woodcut and harvest, spring
  was unlocked again when switching back. Now `offeringYear`/`offeringSeasons`
  store all seasons honoured in a year; old saves are migrated from
  `lastOfferingKey`. The limit stays bounded to four seasons per year.
- **The culture home region could drift after a year.** Grove dedication set
  the region of the chosen grove, but the annual update recomputed it from the
  nearest forest and overwrote it. Profile and calendar could therefore change
  and the lore collection could offer a second region. A dedicated grove is now
  the stable anchor of the culture region; normalisation resets `homeRegion` to
  its `regionId` when a grove exists.

## Known limits

- The browser reference checks the rendered interface and the real state
  transitions; it is not a complete playthrough of all 60 regions.
- The 30 points are implemented as a culture and use layer, not as a separate
  religion with its own clergy simulator. Politics, legitimacy and morale keep
  running through the existing paths.
- Natural disturbances (fire, wind, beetles) stay possible; the grove protects
  against human felling, hunting and fire-watch cutting. That is the intended
  boundary between taboo and natural force.
