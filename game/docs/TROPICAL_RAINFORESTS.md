# Tropical rainforests (1.2.4)

This phase extends the existing deterministic forest system with a complete
tropical rainforest. There is **no second ecosystem**: climate, stand,
resources, fauna, gathering economy, health, rendering and the save path stay
shared. All 65 requirements exist as derived stand properties, real goods,
fauna, hazards and land use.

## Climate

`tropical` joins the five existing climate zones. It supplies:

- a warm, humid temperature and moisture base,
- its own terrain palette with deep green, black water and young alluvial soils,
- evergreen crowns without temperate leaf colour or snow,
- 72% rain and 28% clear, with no snow weight,
- the same 400-day seasons and the same weather and light pipeline.

## Species (13)

- **Kapok tree** (`kapok`, Ceiba pentandra) — buttressed large-leaved, Kapok fibre, Stingless-bee honey, herbs, Orchids
- **Mahogany** (`mahogany`, Swietenia macrophylla) — buttressed medium-leaved, Mahogany, honey, herbs, Tagua nuts
- **Brazil nut** (`brazil-nut`, Bertholletia excelsa) — buttressed large-leaved, Brazil nuts, Copal resin, Tagua nuts, herbs
- **Rubber tree** (`rubber`, Hevea brasiliensis) — medium-leaved, Natural rubber, Rubberwood, Cacao pods, herbs
- **Cacao** (`cacao`, Theobroma cacao) — large-leaved, Cacao pods, Cocoa, Vanilla, Stingless-bee honey
- **Balsa** (`balsa`, Ochroma pyramidale) — giant-leaved, Balsa, Kapok fibre, Passionfruit, Stingless-bee honey
- **Strangler fig** (`fig`, Ficus aurea) — buttressed medium-leaved, Wild figs, Natural rubber, Stingless-bee honey, Bromeliads
- **Rainforest palm** (`palm`, Euterpe precatoria) — emergent giant-leaved, Açaí, Palm fibre, Palm oil, Heart of palm
- **Ironwood** (`ironwood`, Dinizia excelsa) — buttressed small-leaved, Ironwood, Copal resin, Tagua nuts, herbs
- **Rosewood** (`rosewood`, Dalbergia nigra) — small-leaved, Rosewood, Rosewood oil, honey, Orchids
- **Giant bamboo** (`bamboo`, Guadua angustifolia) — small-leaved, Giant bamboo, Bamboo shoots, Rattan, Palm fibre
- **Mangosteen** (`mangosteen`, Garcinia mangostana) — large-leaved, Mangosteen, Rambutan, Durian, herbs
- **Sandalwood** (`sandalwood`, Santalum album) — small-leaved, Sandalwood, Sandalwood oil, Agarwood, Orchids

The 13 species are appended after the 20 temperate species. All existing save
indices stay unchanged.

## Formations (12)

- **Emergent Rainforest** (`tropical-emergent`, Index 40) — Giant kapok, ironwood and Brazil-nut crowns above a closed lower canopy
- **Lowland Rainforest** (`tropical-canopy`, Index 41) — A layered broadleaf canopy of mahogany, rubber, palms and shade-tolerant saplings
- **Floodplain Rainforest** (`tropical-floodplain`, Index 42) — Várzea forest on rich alluvium, with palms, figs and a seasonal high-water line
- **Palm Grove** (`tropical-palm-grove`, Index 43) — A bright palm-dominated grove with açaí, rattan and a wet herb floor
- **Swamp Forest** (`tropical-swamp`, Index 44) — Dark igapó woodland standing in black water, with stilt roots and floating plants
- **Cloud Forest** (`tropical-montane`, Index 45) — Mossy montane rainforest in cool mist, with ironwood, tree ferns and hanging gardens
- **Bamboo Brake** (`tropical-bamboo`, Index 46) — A dense giant-bamboo thicket in a canopy gap, almost impassable without a cut path
- **Treefall Gap** (`tropical-gap`, Index 47) — A sunlit hole in the canopy where balsa, bamboo and fast pioneer growth race upward
- **Secondary Regrowth** (`tropical-secondary`, Index 48) — Young balsa, bamboo and cacao closing over an abandoned clearing
- **Old-growth Rainforest** (`tropical-ancient`, Index 49) — Cathedral-like ancient trees, enormous buttresses, hollows and a deep undisturbed floor
- **Riverbank Forest** (`tropical-riverbank`, Index 50) — A ribbon of figs, palms and bamboo along a river, with a canoe landing and rich alluvium
- **Abandoned Plantation** (`tropical-plantation`, Index 51) — Cacao, rubber and palm rows escaping into a young rainforest understorey

The twelve formations sit as indices 40–51 after the 39 existing formations.
`forestTypeIndex('tropical-emergent') === 40`; older resource saves keep their
meaning.

## 65-point coverage

Each row is its own requirement. The value is derived per stand
deterministically from climate, moisture, elevation, stock, age, light and
species mix, and is visible through `forestSurveyAt()`. No tropical point needs
a separate save counter.

| ID | Requirement | Data field | Evidence |
| --- | --- | --- | --- |
| 1.2.4.1 | Giant tropical broadleaf trees with wide crowns | `largeBroadleafCanopy` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.2 | Trees with enormous buttress roots | `buttressRoots` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.3 | Different trunk forms and bark structures | `trunkBarkVariety` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.4 | Tall giants above the canopy | `emergentGiants` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.5 | Smaller trees in lower vegetation layers | `lowerTrees` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.6 | Tree species with different leaf sizes | `leafSizeVariety` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.7 | Flowering and fruiting tree species | `floweringFruitingTrees` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.8 | Rare and especially old primary-forest trees | `rareAncientTrees` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.9 | Ground layer with ferns, mosses and small plants | `groundFernsMosses` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.10 | Dense shrub and sapling layer | `denseShrubSaplings` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.11 | Lower and upper canopy | `layeredCanopy` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.12 | Single giants above the canopy | `scatteredEmergents` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.13 | Lianas and climbing plants | `lianas` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.14 | Epiphytes and perching plants | `epiphytes` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.15 | Giant ferns | `giantFerns` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.16 | Orchids and bromeliads | `orchidsBromeliads` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.17 | Large-leaved plants | `largeLeafPlants` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.18 | Tropical palms | `palms` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.19 | Fruiting shrubs | `fruitingShrubs` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.20 | Carnivorous plants | `carnivorousPlants` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.21 | Poisonous and medicinal plants | `poisonousMedicinalPlants` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.22 | Rare plant species with special properties | `rareSpecialistPlants` | `stand.tropical.features[id]`, `plants`, `canopyStrata` |
| 1.2.4.23 | Heavily weathered and leached soils | `weatheredLeachedSoil` | `stand.tropical.soil`, `ground` |
| 1.2.4.24 | Damp, dark forest soils | `darkWetSoil` | `stand.tropical.soil`, `ground` |
| 1.2.4.25 | Surface root systems | `surfaceRoots` | `stand.tropical.soil`, `ground` |
| 1.2.4.26 | Decaying plant matter | `decayingMatter` | `stand.tropical.soil`, `ground` |
| 1.2.4.27 | Water pools and small ponds | `pools` | `stand.tropical.soil`, `ground` |
| 1.2.4.28 | Different soil moisture | `soilMoistureVariety` | `stand.tropical.soil`, `ground` |
| 1.2.4.29 | Floodplains near rivers | `floodplain` | `stand.tropical.soil`, `ground` |
| 1.2.4.30 | Frequent heavy rainfall | `heavyRain` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.31 | Permanently high humidity | `highHumidity` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.32 | Small watercourses and streams | `streams` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.33 | Large rivers and side arms | `largeRivers` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.34 | Temporary floods | `temporaryFloods` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.35 | Waterfalls and natural water basins | `waterfallsPools` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.36 | Mist and haze between the crowns | `canopyMist` | `stand.tropical.water`, `weatherWeights` |
| 1.2.4.37 | Monkeys and arboreal mammals | `monkeys` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.38 | Large big cats | `bigCats` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.39 | Tropical birds with striking plumage | `tropicalBirds` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.40 | Snakes, lizards and amphibians | `reptilesAmphibians` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.41 | Many insect species | `insects` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.42 | Fruit-eating animals | `frugivores` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.43 | Specialist species with small ranges | `restrictedSpecies` | `stand.tropical.features[id]`, `fauna`, `forestFaunaFor` |
| 1.2.4.44 | Tropical hardwoods | `tropicalHardwoods` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.45 | Fruits and nuts | `fruitsNuts` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.46 | Spices and aromatic plants | `spices` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.47 | Medicinal plants | `medicinalPlants` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.48 | Natural fibres and resins | `fibresResins` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.49 | Honey and animal products | `honeyAnimalProducts` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.50 | Rare natural materials | `rareMaterials` | `stand.tropical.features[id]`, `goods`, `FOREST_GOODS` |
| 1.2.4.51 | Poisonous plants and animals | `poisonousOrganisms` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.52 | Tropical diseases | `tropicalDiseases` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.53 | Parasites and insect transmission | `parasitesVectors` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.54 | High humidity and fast spoilage of stores | `spoilage` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.55 | Difficult movement through dense undergrowth | `difficultMovement` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.56 | Floods and heavy rain | `floodStormHazard` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.57 | Danger from large predators | `predatorHazard` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.58 | Poor sight and orientation | `visibilityOrientation` | `stand.tropical.hazard`, `workFactor`, `forest-gathering` |
| 1.2.4.59 | Small settlements on rivers and clearings | `settlements` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.60 | Agriculture in suitable areas | `agriculture` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.61 | Plantations and special crops | `plantations` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.62 | Hunting, fishing and gathering | `huntingFishingGathering` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.63 | River-based trade routes | `riverTrade` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.64 | Clearance and long-term ecological consequences | `clearance` | `stand.tropical.landUse`, `clearance`, `regrowth` |
| 1.2.4.65 | Reforestation of abandoned land | `regrowth` | `stand.tropical.landUse`, `clearance`, `regrowth` |

The tests also check that each of the twelve formations really generates, all
65 IDs exist, the 13 species have their own timbers, tropical goods stay
available in winter, snow depth is always 0, land use can create
settlement/field/plantation/regrowth, and a stand stays byte-identical across a
second run.

## Water, soils and hazards

- **Soils:** deeply weathered latosols and leached upland oxisols, dark humid
  humus layers, spreading roots, leaf litter and deadwood. Floodplain
  formations switch to young alluvial soil.
- **Water:** year-round high moisture, streams, rivers, temporary floods,
  ponds, waterfalls and mist. The existing hydrology and weather pipeline stays
  the only source. What is visible is mainly swamp pools, banks, mist and the
  floodplain/bank colouring; the 2D tile world does not draw continuous river
  geometry across tile borders.
- **Hazards:** disease, parasite, poison and predator risk, storm/flood, fast
  spoilage, dense undergrowth and reduced sight. When gathering,
  `tropicalExposure()` calls the existing health logic: disease starts a normal
  outbreak, parasites/poison/predators cause recovery times, storm costs food
  and morale. `spoilForestGoods()` ages perishable gathered goods daily;
  `getForestMovementFactorAt()` turns the undergrowth into a real movement cost
  factor for settlers and porters.
- **Medicine:** `quinine-bark`, `fever-bark`, `cat-claw`, `copaiba-oil` and
  `ipecac` are real gathered goods. They enter the public medicine store
  through `forestDeliveryChannel()` and `addMedicineStock()` and are consumed
  by `applyHerbalRemedy()`.

## Land use

River floodplains and bank forests can carry small settlements, boat landings,
fields and river trade. Abandoned plantations and secondary forests lead to
clearance pressure and regrowth. Land use creates real goods: field crops and
settlement goods become food or medicine, plantation goods and natural
materials become trade goods, and `forestDeliveryChannel()` routes them into
the existing city stores. A river or bank stand gives the `riverTrade` bonus on
sale. `forestRegrowthFactor()` accounts for `clearance` and `regrowth` in
succession, so cleared land regrows more slowly. The renderer draws small
stilt houses, field rows, plantation rows, canoes, stumps and young shoots for
this; the values stay derived from the stand and are not stored as a new map.

## Audit 1.2.4 — status (11.11.2026)

**Required points: 65/65 present.** The data, goods, fauna, hazards and land
use are complete; this pass added the visible paths that were still missing.
The final check on 11.11.2026 confirms 65 unique IDs without gaps; the
production state is commit `6024ebb`.

### Added in this audit

| Points | Addition |
| --- | --- |
| 1.2.4.5, 1.2.4.11 | Own middle tree layer with small crowns between undergrowth and canopy |
| 1.2.4.8 | Old trees gain tree hollows and hanging beard moss |
| 1.2.4.21 | Medicinal plants with flowers and their own leaf shape |
| 1.2.4.22 | Rare ghost orchid as its own bright epiphyte silhouette |
| 1.2.4.25 | Exposed surface roots on the forest floor |
| 1.2.4.26 | Rotting trunks with fungi and moss |
| 1.2.4.32–35 | Stream, river, waterfall and flood values in the stand profile; visible are swamp pools, banks, mist and floodplain colouring |
| 1.2.4.37–43 | Primates, reptiles, fish and amphibians have their own canvas groups; jaguar/ocelot gain fur markings, toucans, macaws and harpies gain colour |
| 1.2.4.51, 1.2.4.53 | Poisonous plants and mosquito/parasite hints in the undergrowth |
| 1.2.4.51–54 | Poison, disease, parasites and spoilage trigger real health events through `tropicalExposure()`; medicine is stored as a reserve and consumed |
| 1.2.4.55 | Dense undergrowth slows settlers and porters through a cached movement factor |
| 1.2.4.59–65 | Settlement, field and plantation goods, river trade bonus and succession with `clearance`/`regrowth` |
| 1.2.4.62–63 | Fish trap on the riverbank and canoe/trade traces |

### Fully present

- **1.2.4.1–20:** tree giants, buttress roots, trunk/bark variety, canopy
  layers, leaf sizes, flowers/fruits, primary-forest trees, ground ferns/mosses,
  shrub/sapling layer, lianas, epiphytes, giant fern, orchids/bromeliads,
  large-leaved plants, palms, fruiting shrubs and pitcher plants.
- **1.2.4.23–29:** weathered latosols, dark humid humus soils, surface roots,
  deadwood/litter, ponds, moisture variety and floodplain soils.
- **1.2.4.37–50:** all tropical fauna groups and the goods paths for hardwoods,
  fruits/nuts, spices, medicine, fibres/resins, honey/animal products and rare
  materials.
- **1.2.4.55, 1.2.4.57, 1.2.4.59–63, 1.2.4.65:** movement/sight pressure,
  predator danger, settlements, agriculture, plantations, hunting/fishing,
  river trade and regrowth.

### Risk and system path instead of separate graphics

- **1.2.4.30, 1.2.4.31, 1.2.4.56:** rain, moisture, storm and flood run through
  the existing weather, water and sight pipeline.
- **1.2.4.52–54:** disease and parasites start an outbreak in the existing
  health system through `tropicalExposure()`; poison and predators cause
  recovery times, storm costs food, and spoilage runs through
  `spoilForestGoods()`. The tropical medicine goods fill the normal medicine
  store. There are no separate malaria/parasite sprites or a second epidemic
  counter.
- **1.2.4.58:** poor sight is a real sight profile (`sightRadius`,
  `visibility`), not a separate image filter.
- **1.2.4.64:** clearance is modelled as `clearance`, stump, stock decline and
  long-term succession; `forestRegrowthFactor()` accounts for `clearance` and
  `regrowth`, so the decade sequence also really slows regrowth. The immediate
  effect is visible; the long-term effect is on the simulation side.

### Open remaining points

**No open required points.** The remaining limit is the form of presentation:
the game is a deterministic 2D canvas world, not a 3D mesh world. Diseases,
injuries and parasites run through existing health states instead of their own
disease sprites; river and stream values are complete in the stand profile but
are not drawn as continuous mesh hydrology across tile borders. The visual
check therefore focuses on clearly readable formations, crowns, undergrowth,
swamp and bank water instead of a second water system.

## Reproduction

```bash
cd game
node --test tests/world/tropical-forest.test.js
npm test
npm run test:campaign
npm run test:tropical-reference
```

The browser reference is under `docs/terrain-reference/tropical-reference.png`,
the season strip under `tropical-seasons.png`, and the full metadata including
all 65 values under `tropical-reference.json`.

## Verification on this head

- `npm test`: 776/776 pass; syntax and relative imports clean for 107 source
  files and 189 UI ids.
- Focused tropical suite: 8/8, including all 65 point ids, all 12 formations,
  deterministic stand generation and the complete tropical shader palette.
- Tropical integration suite: 7/7, covering delivery channels,
  medicine/food/gold delivery, spoilage, land-use goods, movement, succession
  and health exposure.
- `npm run test:tropical-reference`: 12/12 formations and four seasonal frames
  captured on WebKit WebGL at 800 × 800. The metadata records all 65 features
  for every formation.
- `npm run test:campaign`: 10,040 ticks, 25 years, 13/13 ambitions, no game
  over, 0.821 ms per tick.
- Extended playtest: 100-year campaign 40,040 ticks / 13/13 / 0.823 ms per tick;
  browser playability 1,200 ticks at 60 FPS with no page or console errors;
  full Chromium E2E suite passed.
- Chronicle audit: wildlife and fishing each played through three stages in the
  real event modal, all four queued rewards drawn, all political faction deltas
  matched, and both entries recorded in `completedThreads`.
