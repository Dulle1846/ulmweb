# Regional Forest Economy 1.2.23.1.151–180

**Status:** implemented and wired as game mechanics (v3.77.0)
**Data model:** `js/world/forest-industries.js`
**Runtime:** `js/systems/forest-industries.js`
**Browser reference:** `npm run test:forest-industry-ui`

The thirty points are **one integrated forest economy**, not a second
simulator. They use the existing regional forest stands, the forest gathering,
the sawmill, the carrier logistics, the goods warehouses, the central goods
audit, the market and the Forest Atlas. The only new building type is the
**Forest Works** (`TYPE.FOREST_WORKS = 89`); the sawmill gains profiles instead
of new building IDs. Old saves, recipes, trade routes and the deterministic
tick order therefore stay intact.

## The player path

1. **Read the forest.** The Forest Atlas and the sawmill dossier name the wood
   species, quality, growth form and the regional building form. The player
   decides whether a stand should supply construction timber, furniture wood,
   ship timber, bow wood, firewood or industrial raw material.
2. **Equip the sawmill.** Five profiles change intake and yield. A hardwood
   sawmill accepts only hardwood and produces one extra board; a softwood
   profile produces extra firewood; ship and bow profiles produce their own
   special assortments.
3. **Build Forest Works.** The building has 17 selectable production paths.
   Each path names its standard inputs, raw materials from the running forest
   gathering and its finished good. The mode stays saved on the building.
4. **Connect raw material and logistics.** Standard goods arrive as real
   carrier orders. Resin, bark, cork, berries, herbs, mushrooms, fish, palm oil
   and mulberry leaf come from the `forestGathering.stock` of the managed
   forest. No workshop invents raw material from nothing.
5. **Sell or process further.** Finished goods sit in the normal goods
   warehouse. The Atlas shows real stock and sells directly from the warehouse;
   furniture, pitch, tar, paper, silk, rubber, bamboo fibre, palm oil, palm
   thatch and spices run through the same market prices as every other good.
6. **Specialise over decades.** The player can build a different niche per
   region: cork oak and tannin in the Mediterranean, teak and lacquered
   furniture in the tropics, red cedar and ship resin on the coast, mulberry
   groves for silk, bamboo for light construction, palm oil and spices for
   long-distance trade.

## 151–154: Wood, quality, sawmills and furniture

### 151 Regional wood species

Eighteen wood species each carry hardness, elasticity, rot resistance,
density, workability, grain and a descriptive note. The same values are read
by the sawmill, by Forest Works, by the market and by the Atlas.

| Wood | Character | Natural focus |
| --- | --- | --- |
| `nothofagus-timber` | tough southern beech, steam-bendable | temperate rainforest |
| `podocarpus-timber` | fine, stable softwood | temperate rainforest |
| `treefern-timber` | soft and fibrous | temperate rainforest |
| `redwood-timber` | very long, straight, rot-resistant | coastal conifer forest |
| `sitka-timber` | light, resonant, elastic | coastal conifer forest |
| `hemlock-timber` | general construction softwood | coastal conifer forest |
| `eucalyptus-timber` | dense, abrasive, springy | sclerophyll forest |
| `cork-timber` | dense, rot-resistant cork oak | Mediterranean sclerophyll forest |
| `holm-timber` | extremely hard holm oak | Mediterranean sclerophyll forest |
| `aleppo-timber` | resinous Mediterranean pine | Mediterranean conifer forest |
| `miombo-timber` | dry-season hardwood | Miombo |
| `teak-timber` | oily, dimensionally stable, rot-resistant | teak/monsoon forest |
| `sal-timber` | heavy construction wood | sal/monsoon forest |
| `dipterocarp-timber` | tall tropical hardwood | tropical rainforest |
| `mangrove-timber` | salt-resistant, tough, boat-worthy | mangrove |
| `laurel-timber` | fine, insect-repelling furniture wood | laurel forest |
| `poplar-timber` | light, fast, splittable | floodplain forest |
| `tamarisk-timber` | salt-tolerant, pliable | riparian/dry forest |

### 152 Wood quality classes

Every batch receives a grade from eight classes: **Construction**, **Furniture**,
**Export**, **Ship timber**, **Bow stave**, **Fuel**, **Fibre** and **Cork**.
The grade links wood species, saw profile and region; it drives the price and
is visible in the dossier. A bow profile can turn elastic mangrove or Sitka
into a bow stave, but not soft tree fern.

### 153 Specialised sawmills

| Profile | Intake | Effect |
| --- | --- | --- |
| General saw bench | all logs | neutral batch |
| Hardwood saw | hardwood | +1 board, −1 firewood, furniture quality |
| Softwood saw | softwood | +1 firewood, construction quality |
| Ship timber saw | ship-worthy logs | −1 board, ship timber |
| Bow stave bench | elastic woods | −1 board, bow staves |

The profile is saved on the building entity and restored on load. The choice is
a real game decision because it changes intake, yield, quality and market price
at the same time.

### 154 Regional furniture manufactories

The **Furniture manufactory** mode consumes two boards and produces one piece
of furniture. The style comes from the region of the works, not from a global
list:

| Style | Region | Markup |
| --- | --- | --- |
| Nordic plank | boreal taiga | +8 % |
| Rainforest bentwood | temperate rainforest | +12 % |
| Citrus inlay | Mediterranean sclerophyll forest | +16 % |
| Carved oak | temperate broadleaf forest | +10 % |
| Lacquered cane | tropics | +18 % |
| Wrought acacia | savanna | +12 % |
| Driftwood | coast | +8 % |
| Alpine joined | mountains | +10 % |
| Steam-bent | wetland | +9 % |
| Court joinery | standard | +6 % |

So the same recipe is a different product in two realms. A Mediterranean works
with citrus inlay earns a different price than a Nordic plank manufactory,
without a second recipe engine.

## 155–160: Resin, pitch, cork, tannin, dyes and medicine

- **155 Resin** comes as a seasonal raw material from conifer and mixed
  forests. It feeds the Resin still and is an input for pitch, tar and
  medicine.
- **156 Pitch and tar** are produced in the Resin still and the Tar kiln. They
  are real goods for shipbuilding and siege demand; the market price reacts to
  demand, and the Atlas names the consumer.
- **157 Cork** comes only from the cork oak. The Cork stripping shed processes
  `cork-bark` into cork; only Mediterranean cork oak stands supply the bark.
  That makes the site a long-term export advantage.
- **158 Tannins** are made in the Tannin yard from bark. Tannery and dye works
  read the same good; bark becomes a by-product with a real price.
- **159 Natural dyes** are made in the Dye works from berries, lichens and
  tannin. The recipe accepts several regional berry kinds, so the player can
  fit the forest stand to the colour palette.
- **160 Medicine** is made in the Forest apothecary from herbs, bark and resin.
  It is a normal good and reaches the existing health and trade consumers; the
  workshop is not an isolated healing spell.

## 161–167: Food, hunting, bees, fish and pasture

These points use the existing forest gathering and the existing wild/herd
paths. The new industrial raw materials are kept in `forestGathering` and
gathered through the known gathering, hunting, fishing and pasture paths:

- **161 Fruit and berries** are seasonal food and an input for preserves and
  dyes. Regional berry kinds have different windows; the stock is limited and
  regrows.
- **162 Nuts and seeds** are durable stores and are used in the preserve
  kitchen. They give the forest a harvest that does not spoil at once.
- **163 Mushrooms** are a seasonal food and trade good. The preserve kitchen
  makes them durable; the Atlas shows season and stock.
- **164 Hunting** uses the existing regional game species and the wild stocks.
  The yield is limited, seasonal and depends on forest health; predators and
  prey stay part of the same food web.
- **165 Honey and wax** come from forest beekeeping. They are food, trade good
  and raw material for the existing bee/forest products.
- **166 Fishing** in forest streams and floodplains supplies `river-fish`/`lake-fish`.
  The Stream smokehouse turns it into durable smoked fish.
- **167 Forest pasture** stays bound to the existing herd and pasture capacity.
  Cattle, sheep and goats compete with game and wood regrowth; pasture is not a
  free bonus.

## 168–170: Charcoal, tar kilns and potash

- **168 Charcoal.** The Charcoal clamp consumes three firewood and produces
  two charcoal. Charcoal is a normal good for smiths, metallurgy and winter
  demand; the works is a permanent buyer for firewood.
- **169 Tar kilns.** The Tar kiln consumes resin and some firewood and produces
  tar. Together with pitch it serves shipbuilding and sieges.
- **170 Potash.** The Potash works consumes firewood and bark and produces
  potash. It is a finished good for glass and soap and makes ash and bark a
  tradable by-product.

All three paths run in `runForestWorks` with the same reserve targets and the
same warehouse as the other workshops. No path can flood the market with
unlimited output.

## 171–174: Construction timber, firewood, shipbuilding and bow making

- **171 Construction and firewood** are separate assortments. The batch planner
  decides from the saw profile whether a log ends as construction timber, board
  or firewood; the stocks are kept apart.
- **172 Firewood demand** comes from households, workshops, charcoal and
  winter. Demand is a real consumer, not just a number in the warehouse; a
  works without firewood cannot run its batch.
- **173 Ship timber** comes from long, straight logs in the Ship-timber profile.
  It is its own finished good with its own price and a real consumer in
  shipbuilding.
- **174 Bow wood** comes from elastic woods in the Bow-stave profile.
  Elasticity and wood species decide whether the batch yields bow staves; soft
  woods are refused.

## 175–180: Paper, silk, rubber, bamboo, palm oil and spices

- **175 Paper** is made in the Paper mill from bark, herbs and water. Paper is
  a normal good for administration, trade and the existing paper consumers.
- **176 Silk** is made in the Mulberry silk house from mulberry leaf. Only
  mulberry groves supply the leaf; the works makes a specialised forest a
  long-term silk site.
- **177 Rubber** is made in the Rubber press from `natural-rubber`. The
  tropical raw material becomes a finished good with its own market and
  consumer.
- **178 Bamboo fibre** is made in the Bamboo splitting yard from bamboo. It is
  a light construction and weaving good and opens a non-wood export for
  tropical forests.
- **179 Palm oil and palm thatch** are made in the Palm press and thatch yard
  from `palm-oil` and `palm-fibre`. Both goods have their own consumers and
  prices; the works is not a mere wood substitute.
- **180 Spices** are made in the Spice sorting house from pepper, cinnamon,
  nutmeg, cloves, cardamom or allspice. The recipe accepts several regional
  spices; that makes long-distance trade and site choice a real decision.

## The 17 workshop paths

| Mode | Standard input | Raw material | Output |
| --- | --- | --- | --- |
| Charcoal clamp | 3 firewood | — | 2 charcoal |
| Potash works | 3 firewood | 1 bark | 1 potash |
| Furniture manufactory | 2 boards | — | 1 furniture |
| Resin still | — | 3 resin | 2 pitch |
| Tar kiln | 1 firewood | 4 resin | 2 tar |
| Tannin yard | — | 3 bark | 2 tannin |
| Dye works | 1 tannin | 2 berries + 1 lichen | 2 dye |
| Forest apothecary | — | 2 herbs + 1 bark + 1 resin | 1 medicine |
| Paper mill | 2 water | 2 bark + 1 herbs | 2 paper |
| Mulberry silk house | 1 firewood | 3 mulberry leaf | 2 silk |
| Rubber press | — | 3 natural rubber | 2 rubber |
| Bamboo splitting yard | — | 3 bamboo | 2 bamboo fibre |
| Palm press and thatch yard | — | 2 palm oil + 2 palm fibre | 2 palm oil + 1 palm thatch |
| Spice sorting house | — | 2 pepper + 2 cinnamon | 2 spices |
| Cork stripping shed | — | 3 cork bark | 2 cork |
| Stream smokehouse | 1 firewood | 3 river fish | 2 smoked fish |
| Forest preserve kitchen | 1 water | 2 berries + 2 mushrooms | 2 preserves |

The table is the player manual; the binding definition is in
`FOREST_WORKS_MODES`. A mode can run only if its site can actually supply the
required raw materials. `modeFitsStand()` checks the region before the player
starts the batch.

## Market, reserve targets and long-term motivation

The Forest Atlas shows for every finished good the physical stock, the sale
price and a direct sell button. The sale goes through `getPhysicalStock()` and
the same goods accounting as every other trade. The workshop produces only up
to the shared reserve targets; that keeps a works profitable without filling
the warehouses without limit.

Over time several overlapping goals appear:

- **Site choice:** cork, teak, red cedar and mulberry leaf are not available
  everywhere. A realm cannot serve every niche optimally at once.
- **Forest care:** whoever wants bark, resin and berries must treat the stand
  differently from a pure saw-timber realm. The harvest is limited and
  regenerates.
- **Quality:** a higher saw profile and better logs produce better quality
  classes and higher prices; that pays off over decades.
- **Trade:** finished goods with their own price and consumer create new
  exports and new dependencies. A war or a blockade no longer hits only grain.
- **Labour:** every workshop needs workers. The forest turns from raw-material
  supplier into employer and tax base.

## 3.76.0 — Living forest guild, master workshops and clinic supply

The thirty points were fully built, but the twenty finished goods still mostly
had only one market. 3.76.0 closes that gap with three real, recurring
consumers. The count stays the same: **30/30 points**, 18 wood species, 8
quality classes, 5 saw profiles, 17 workshop paths, 20 goods, 10 furniture
styles and 1,680 audit requirements. What is new is the long chain after them.

### What was actually added

- **16 guild patrons** cover all twenty finished goods. Each patron has a
  political standing, its own order, an order text and a minimum tier. The
  range runs from the Worshipful Company of Goldsmiths (charcoal, potash) to
  the Crown Navy (ship timber, pitch, tar) and the Society of Woodland
  Explorers (rubber, bamboo fibre, palm thatch, spices).
- **Three active commissions** are always on the board. After delivery or
  expiry a new commission is drawn at once from the saved deterministic
  stream. There is no finite commission list and no unlimited history: only
  three active commissions and the last twelve archive rows.
- **Ten renown tiers** from Harbour Factor (0) to Eternal Patron (760). Each
  tier raises the market price of all forest goods permanently by +2 %, up to
  +18 %. Higher tiers unlock more exotic patrons and larger, more expensive
  deliveries. Renown is therefore long-term progress that makes new sales
  better, instead of only a number in the dossier.
- **Real delivery:** `deliverForestCommission` first checks the actual
  unreserved warehouse stock. If enough goods are there, the goods are taken
  from the matching warehouses through `consumeFromWarehouse`, booked as a
  goods movement and paid through `addResource("gold")`. If goods are missing,
  nothing happens; no partial amount is consumed and no gold is created.
- **Guild politics:** a delivery raises guild reputation and legitimacy and
  moves the patron's faction through `applyPoliticalEffects`. An expired
  commission costs 3 renown and some guild reputation; the board keeps
  rotating. Forest economy, court, faith and diplomacy therefore hang on the
  same politics simulation.
- **Four mastery tiers per workshop:** Apprentice (0 batches), Journeyman (12),
  Master (36), Guild Master (80). Each tier stores only one number on the
  building (`forestBatches`), grants a permanent furniture prestige bonus and,
  from tier 2, deterministically creates one extra unit per 8, 5 or 3 batches.
  The bonus runs through `addLocalOutput` and respects the physical output
  warehouse and the reserve limits.
- **Clinic supply:** `supplyClinicMedicine(6)` takes medicine from real forest
  warehouses and fills the existing public clinic stock
  (`MEDICINE_MAX_STOCK = 60`). The Atlas display names the available warehouse
  stock and the current clinic stock. The apothecary recipe therefore has a
  real player path to a treated illness.
- **UI:** the Forest Atlas shows guild standing, renown progress, the three
  patron cards with amount, stock, reward, deadline and delivery button, the
  last twelve commissions and the clinic supply. The building dossier shows
  mastery rank, batches and the next tier.

### How this deepens the deep simulation

The new chain is deliberately not a parallel economy. A commission reads
`warehouse.stored` and `warehouse.reservedOut`, writes a goods movement and a
gold movement, changes `politics` and lands in the same event log as taxes,
wars and court cases. Workshop mastery comes only from real `runForestWorks`
batches. Clinic medicine runs through the same logistics and the same health
stock as outbreaks and healers. So the rule holds:
**ecology → gathering → workshop → carrier → warehouse → guild/clinic → gold,
renown, faction, health.** Every interruption is visible to the player.

### Endless content, but bounded state

The board is an endless generator with a fixed memory image: 16 patrons,
several goods per patron, tier-dependent amounts, deterministic rewards and
three rotating slots. A 100-year realm can keep playing without the history
growing without limit or a second simulator appearing. New content can later
enter the catalogue as more patrons, goods or commission types without
changing the runtime shape.

## Integration and storage

- **Data:** `WOOD_PROPERTIES`, `WOOD_QUALITY_CLASSES`, `SAW_PROFILES`,
  `FOREST_WORKS_MODES`, `FURNITURE_STYLES`, `INDUSTRY_GOODS` and
  `FOREST_INDUSTRY_REQUIREMENTS`.
- **Runtime:** `runForestWorks`, `updateForestIndustry`, `forestWorksStatus`,
  `setForestWorksMode`, `setSawProfile`, `forestIndustrySummary`,
  `industryQuote`, `industrySaleRows`, `sellForestIndustryGood`,
  `supplyClinicMedicine`, `forestMasteryFor`; guild runtime in
  `js/systems/forest-guild.js` with `ensureForestGuild`,
  `deliverForestCommission`, `updateForestGuild`, `forestGuildSummary` and
  `consumeIndustryGoodFromWarehouses`.
- **Building:** `TYPE.FOREST_WORKS = 89`, build cost 38 wood / 18 stone / 10
  gold, two jobs, profession `woodwright`.
- **Logistics:** `RECIPES[TYPE.FOREST_WORKS]` is a `custom` recipe with 48
  input/output capacity; `requestSupply` accepts `acceptedInputs`.
- **Save:** `sawProfile`, `forestMode` and `forestBatches` are serialised on
  the entity and restored on load. The guild state lives under
  `economy.productionChains.forestGuild`; the existing
  `restoreEconomyCycleState` keeps it without migration. Old saves open with a
  freshly drawn board and no loss of progress.
- **Cadence:** `FOREST_INDUSTRY_INTERVAL = 30`, at most eight workshops per
  run; `FOREST_GUILD_INTERVAL = 30`, at most three expiring commissions per
  check. No unlimited work per frame.
- **UI:** management dossier with saw profile, workshop mode, status, batches,
  mastery, batch button and sale; Forest Atlas with the 17-path catalogue,
  market, guild board, clinic supply and the 30 guides.

## Verification

```bash
cd game
npm test
npm run test:forest-industry-ui
npm run test:campaign
npm run spec:audit
```

The browser reference builds a real Forest Works, opens the Atlas and the field
guide, fills a warehouse-based guild commission, supplies the clinic with
medicine, sells charcoal from the warehouse, switches the workshop mode and
runs a real batch. The focused system tests also check deterministic boards,
expiry/rotation, mastery bonuses and the clinic's warehouse withdrawal. The
spec audit runs all thirty points as their own section `1.2.23.1.151–180`;
every entry names its real consumer. The 25-year campaign stays deterministic
and green.

## 3.77.0 — Certified commissions, caravans, patron pacts and grand consumers

This pass closes the five previously open player paths. The forest economy
stays a chain over existing warehouses, carriers, politics and research; there
is no new currency and no second simulator.

- **Furniture style and minimum quality:** every furniture commission now names
  a style and a quality class. `deliverForestCommission` checks the unreserved
  furniture stock **and** the matching provenance lots before it takes
  anything. Without full proof the goods stay untouched.
- **Guild caravans:** every new commission starts a caravan. Arrival, delay and
  ambush come deterministically from the saved guild PRNG. Delivery is
  possible only after `arrived`; an ambush demands paid escort. Only a small
  caravan state is saved per commission.
- **16 patron pacts:** three deliveries to the same patron unlock its permanent,
  individual bonus (goods price, research or naval trade). The pact runs
  through the same `politics`/reputation paths and is visible in the patron
  register.
- **Shipyard and paper mill:** `TYPE.SHIPYARD = 90` consumes ship timber,
  pitch, tar, charcoal and potash for fleet hulls; `TYPE.PAPER_MILL = 91`
  consumes paper, potash and charcoal for research reserve. Both are normal
  buildings supplied by carriers with a visible status `ready`, `starved` or
  `unstaffed`. A shortage consumes no partial goods.
- **Masterworks with provenance:** rare, deterministically rolled masterwork
  furniture from mastery batches carries style, region, workshop, master, year,
  value and prestige. It appears in the dynasty archive and in the guild area;
  the provenance ledger is capped at 120 lots, the masterwork archive at 24
  entries.
- **New limits:** `FOREST_FURNITURE_LOT_LIMIT = 120`,
  `FOREST_MASTERWORK_LIMIT = 24`, `FOREST_GUILD_ACTIVE_LIMIT = 3`,
  `GRAND_CONSUMER_INTERVAL = 60`. Old saves receive default values; old
  commissions get an already arrived legacy caravan.

Verified with focused system tests, the full `npm test`, the 25-year campaign,
the spec audit and `test:forest-industry-ui` including a screenshot of guild
commission, caravan, shipyard/paper mill and dynasty provenance.
