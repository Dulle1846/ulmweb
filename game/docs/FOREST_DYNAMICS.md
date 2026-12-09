# Tree species, mixture, genetics and succession · 1.2.23.1.061–090

> **Status: implemented, deepened and wired as game mechanics (v3.61.0).** The 30 points run as a pure, derived
> `forest-dynamics` layer over the existing `forestStandAt()` contract. There
> is no second forest simulator, no new map, no new save type and
> no extra per-tick loop. Every forest tile computes the same deterministic
> dynamics from species, age, disturbance, site and management when it is read.
> Stand, resource node, regrowth, timber harvest, gathering, atlas
> and inspector read exactly this data set.

## 1. Architecture

`js/world/forest-dynamics.js` is a pure function:

```js
forestDynamicsFor({
  species, speciesWeightTotal, dominantShare, speciesDiversity, evenness,
  ageClass, canopy, density, clearing, edge, moisture, temperature, height,
  coniferShare, broadleafShare, deadwood, litter, humus, moss, shrub, bramble,
  berry, sapling, herb, grass, flowers, ageStructure, compaction,
  browsingPressure, logs, stumps, successionProgress, disturbance, succession,
  regionalType, tropical, pureIsland, silviculture, formationId,
  understoryType, stockRatio,
})
```

It returns `composition`, `age`, `regeneration`, `health`, `hazard`,
`silviculture`, `structure`, `soil`, `goods` and the `working` profile derived
from them. The result is not
stored; it falls out of the existing, save-compatible stand values.
`forestStandAt()` attaches it as `stand.dynamics`, mirrors the new
sub-profiles into `stand.structure` and passes the most important fields on to
`getResourceNodeAt()`. The new inputs are not save fields: age,
compaction, browsing, logs, stumps and succession progress already exist
in the stand and are only passed through to the derivation.

The regional layer blends the 60 type species with the local base formation:
**60 % regional species, 40 % original stand**. Then
`balanceRegionalSpecies()` holds the basic identity: an oak forest stays an oak
forest with at most 38 % conifer, a pure conifer forest keeps at least
94 % conifer; true mixed formations stay free. So an oak forest stays an oak
forest, while the regional species help shape the actual canopy space. The
mixture is not only shown:
`forestPickSpecies()` and with it the renderer, the mixture class, the
seed source and the timber harvest read the same weights.

## 1b. Depth of the 30 points (v3.59.0, game role v3.60.0)

The first stage usually had one metric per point. The deepened stage
gives every point its own connected sub-profile. All values are
bounded (0–1, years, cm, ha or stems/ha), deterministic and computed from the
stand; there is still no extra save state.

| Point | Deepened sub-profile | New, real consumers |
|---|---|---|
| **061** Regional sets | `composition.provenance` with `regional`, `local`, `source`, `regionalSpecies`; `composition.cohorts[]` with species, label, share, role, age cohort, seed source, disease risk and timber share | Atlas `MIX`/species chips, inspector, timber ledger, gathered goods |
| **062** Degree of mixture | `purity`, `dominantShare`, `speciesCount`, `evenness`, `mixtureClass`, `pureIsland`; every cohort carries its role `pioneer`/`matrix`/`climax` | Atlas `MIX`, `COHORTS`, inspector mixture class, harvest yield |
| **063** Pioneers | `pioneerSpecies`, `pioneerShare`, `roleForTraits()`, `seedSource`; young cohorts have `young` age and pioneer role | Pioneer phase, seed bank, regeneration, atlas |
| **064** Climax species | `climaxSpecies`, `climaxShare`, `roleForTraits()`; climax cohorts switch to `ancient` from 24 % age and deliver mother-tree seed | Climax phase, mother trees, genetics, atlas |
| **065** Age classes | `age.cohorts {young,mature,ancient}`, `standAgeYears`, `spreadYears`, `dominantCohort`, `uneven`; six phases stay the timeline | Atlas `COHORTS`/`PHASE`, inspector, rotation, timber factor |
| **066** Deadwood | `structure.deadwoodProfile` with `total`, `standing`, `fallen`, `stumps`, `decay`, `habitat`, `cavityTreesPerHa`; the sum of the three fractions is exactly `total` | Fire load, humus, mycorrhiza, habitat score, atlas `DEADWOOD`, inspector |
| **067** Natural regeneration | `seedRain`, `germination`, `seedlingBank`, `saplingRecruitment`, `browseBrake`, `compactionBrake`, `naturalRegeneration`, `factor`, `seedSource` | `forestRegrowthFactor()` in the 400-day slices, atlas `REGEN`, inspector |
| **068** Seed bank | `seedBankViability`, `buriedSeedYears`, `seedBank`, serotiny and fire bonus; the bank stays readable after the disturbance | Regeneration, post-fire stand, atlas `SEED BANK`, inspector |
| **069** Mother trees | `motherTrees`, `motherTreesPerHa`, `motherTreesBySpecies[]` with species, label, share and stems/ha | Seed quality, natural regeneration, atlas/inspector |
| **070** Genetics | `geneticDiversity`, `inbreedingRisk`, `provenance`; pure islands, age, edge and mixture feed in | Disease resistance, regeneration, atlas `GENETICS` |
| **071** Disease resistance | `diseaseResistance`, `pestFactor`, species-specific `disease` trait and cohort disease risk | Real `pestRisk`, disturbance susceptibility, atlas `SITE FIT` |
| **072** Site adaptation | `droughtStress`, `wetStress`, `coldStress`, `siteFitness`; soil, height, moisture and species traits | Productivity, resistance, regeneration, atlas/inspector |
| **073** Succession | `phase`, `phaseIndex`, `FOREST_PHASES`, `successionProgress`, `gapAge`; progress lengthens gap age and regeneration | Existing disturbance succession, atlas `PHASE`, inspector |
| **074** Disturbance regime | `regime {fire,wind,ice,water,dominant,label,driver,severity,patchSizeHa,refugia,returnIntervalYears}` | `fireRiskDelta`, `windFactor`, atlas `REGIME`, inspector |
| **075** Wood pasture | `browsePressure`, `grazingPressure`, `retentionTreesPerHa`, `woodPasture`; cattle browsing slows real regeneration | Regeneration, `forestRegrowthFactor()`, atlas system counter |
| **076** Coppice | `stoolsPerHa`, `harvestIntensity`, `rotationProgress`, `ageToRotationYears`, `coppice` | Short rotation, coppice shoots, timber yield |
| **077** Coppice with standards | `standardsPerHa`, `stoolsPerHa`, `canopyTarget`, `coppice`, standards/underwood | Standards and underwood in yield and atlas |
| **078** High forest | `timberFactor`, `rotationYears`, `retentionTreesPerHa`, `canopyTarget` | Long rotation, lumber-camp batch, thinning |
| **079** Selection forest | `selection`, `retentionTreesPerHa`, `harvestIntensity`, `canopyTarget`, single-stem rotation | Selection harvest and permanent stand |
| **080** Continuous cover | `continuousCover`, `retentionTreesPerHa`, `rotationProgress`, high regeneration factor | Close-to-nature management without clear-cutting |
| **081** Forest edges | `structure.edgeProfile {active,widthM,mantleCover,species,lightBonus}` plus `edgeDiversity` | Edge diversity, light, lianas, game, atlas `EDGE` |
| **082** Light woodland | `lightWoodland`, `canopyTarget`, `gapProfile.light`, herb layer and grass | Open canopy, pasture, atlas `LIGHT` |
| **083** Canopy gaps | `structure.gapProfile {fraction,age,sizeClass,origin,light,regenerationShare}`; `gapOrigin` from storm, fire, harvest or age | Gap age, regeneration, atlas `GAPS`, inspector |
| **084** Lianas | `structure.lianaProfile {cover,types,goods}`; temperate ivy/honeysuckle, tropical rattan/liana vines | Rattan/willow withies, edge structure, atlas `STRUCTURE` |
| **085** Epiphytes | `structure.epiphyteProfile {cover,groups,richness}` with moss, lichen, fern, orchid | Moss, lichen, orchids, atlas/inspector |
| **086** Understory | `understoryProfile {shrub,sapling,browse,label}`, `layers`, `shrubLayer`, `saplingLayer` | Habitat, cover, browsing, game, atlas `STRUCTURE` |
| **087** Herb layer | `herbProfile {cover,food,medicine,flowering}`, `herbFood`, `medicinalHerbs` | Herb/medicine yield, game, atlas `HERB` |
| **088** Root depth | `soil.rootingType` (`Deep taproot`/`Heart root`/`Sinker roots`/`Shallow plate`), `rootDepth`, `waterUptake`, `topsoilUptake`, `subsoilUptake` | Waterlogging, drought stress, atlas `SOIL` |
| **089** Litter/humus | `litterProfile {broadleaf,needle,depthCm,quality,cToN}`, `humusDepthCm`, `humusForm`, `decomposition` | Mull/moder/mor, mushroom yield, atlas `SOIL`/`MYCORRHIZA` |
| **090** Mycorrhiza | `mycorrhiza`, `mycorrhizaType` (`Ectomycorrhizal`/`Arbuscular`/`Mixed network`), `networkReachM`, `mycorrhizaLabel` | Regeneration, resistance, mushroom yield, atlas/inspector |

## 2. The 30 points

| Point | Implementation | Effect / proof |
|---|---|---|
| **061** Regional tree-species sets | `blendedRegionalSpecies()` unites the species of all 60 `REGIONAL_FOREST_TYPES` with the base formation; 60 % regional, 40 % local weights; every key exists in `FOREST_SPECIES` | `stand.species`, `pickSpecies()`, `mixture`, dynamics and `forestSpecies` use the regional composition. Test: regional keys in the stand, `regionalShare > 0.4` |
| **062** Pure to mixed forest | `composition.purity`, `dominantShare`, `evenness`, `mixtureClass` (`pure`, `dominant`, `even`, `mixed`) plus real `pureIsland` patches | Atlas/inspector show class and purity; pure islands deliver the island species for every tree roll. Test: all classes in a real realm |
| **063** Pioneer species on young disturbed ground | 14 species traits, including `pioneer`; fire, clear-cut and windthrow formations carry birch/rowan; `pioneerSpecies` and `phase = pioneer` | More pioneer species and a larger seed bank on disturbed ground. Test: disturbed stands carry birch/rowan, pioneer phase present |
| **064** Climax species in old stands | `shade` trait, `climaxSpecies`, normalised `pioneerShare`/`climaxShare`, climax phase | Old closed stands visibly tip to the climax species. Test: climax stands have `climaxShare > pioneerShare` |
| **065** Age classes and stand phases | `age.class`, `age.phase`, `age.phaseIndex`, `age.phases`, `rotationYears`; six phases from pioneer to climax | Every forest type has a readable phase; rotation follows system and longevity. Test: all six phases in the realm, phase matches the age class |
| **066** Deadwood as its own quantity | `deadwood` from logs, stumps, age and disease; dynamics use it for fire load, humus and habitat | Deadwood drives fire, mycorrhiza, decomposition and habitat. Test: old > mature > young, `structure.deadwood` identical |
| **067** Natural regeneration from the stand | `seedBank`, `motherTrees`, `seedQuality`, `naturalRegeneration`, `regeneration.factor` | `forestRegrowthFactor()` multiplies the factor into the existing 400-day slices; no new state. Test: the factor speeds up or slows the existing regeneration |
| **068** Seed bank after disturbances | `seedBank` rises with pioneer share, serotiny, litter and disturbance; fire raises it | After fire more germinable material is ready. Test: burn > undisturbed |
| **069** Mother trees for seed | `motherTrees`, `motherTreesPerHa`, `seedQuality`; old stands deliver more and better seed | High seed quality raises natural regeneration. Test: old > young for mother trees and quality |
| **070** Genetic diversity | `geneticDiversity` from species diversity, evenness, purity, edge and age; `inbreedingRisk` | Pure islands are genetically narrower, mixed stands broader. Test: pure < mixed, inbreeding risk > |
| **071** Regional disease resistance | `disease` trait per species, `diseaseResistance`, `pestFactor` | Resistance lowers the real `pestRisk` in the stand; susceptible species raise it. Test: oak > elm, elm > pest factor |
| **072** Site adaptation | `drought`, `wet`, `cold`, `root`; `siteFitness`, `droughtStress`, `wetStress`, `coldStress` | Drought, wetness and height/cold change fitness and productivity. Test: pine dry > alder dry; alder wet > pine wet |
| **073** Succession pioneer → climax | `forestSuccessionStage()` is translated into `phase`; `pioneer`, `thicket`, `pole`, `mature`, `old-growth`, `climax` | Existing disturbance succession stays the only timeline. Test: fresh → pioneer, young → thicket, recovery → pole, old → climax |
| **074** Regional disturbance regimes | `hazard.regime` with fire, wind, ice and water; regional fire/flood values, height, canopy closure and deadwood | The dominant regime and its rotation are readable; fire risk and wind exposure are really modulated. Test: dry pine more fire-dominated than wet alder, spruce more ice-dominated than pine |
| **075** Wood pasture | `wood-pasture` from `mixed-open`/grazing and open canopy; `browsePressure`, `woodPasture` | Cattle browsing slows regeneration, the open structure stays. Test: system detected, browsing pressure > high forest |
| **076** Coppice | `coppice` from `swamp-carr`/coppice use; short rotation, high regeneration factor | Coppice shoots are kept as their own system. Test: a real `swamp-carr` stand is `coppice` |
| **077** Coppice with standards | `coppice-with-standards` from the formation of the same name; standards/underwood, 30-year base rotation | The mixture of standards and underwood stays visible and harvestable. Test: system, label, rotation |
| **078** High forest | Default `high-forest` for closed high forests; long rotation, high timber factor | Long rotations and high sawlog yield. Test: default system and rotation > 100 years |
| **079** Selection forest | `selection-forest`/`selection-felling`; single-stem use, `selection`, `continuousCover` | Uneven-aged stand with continuous removal. Test: system and continuous-cover flag |
| **080** Continuous cover | `continuous-cover` for species-rich, uneven-aged mixed stands; permanent cover, high regeneration factor | Close-to-nature management without clear-cutting. Test: mixed stand becomes continuous cover, regeneration > high forest |
| **081** Forest edges and ecotones | `edge`, `clearing`, `edgeDiversity`, `ecotone`; light, herb and liana bonus | The edge has its own species diversity and more food. Test: edge > interior |
| **082** Light woodland | `lightWoodland` with open canopy and a high herb layer; light transmission and grass/herb | Open canopies allow ground vegetation and pasture. Test: light + herb-rich = light woodland |
| **083** Canopy gaps | `canopyGap` from clearing, disturbance and age; `gapAge` from succession | Gaps are real structure, not just a colour patch. Test: gap > 30 %, age present |
| **084** Lianas | `lianaCover` from moisture, age, edge and broadleaf; tropical lianas from the rainforest profile | Lianas carry structure, rattan/willow withies and edge diversity; the renderer draws climbers at close zoom. Test: wet/old > dry, tropical > temperate |
| **085** Epiphytes | `epiphyteCover` from moisture, moss, canopy closure, age and tropical profile | Moss, lichen and orchids are offered as goods; the renderer places trunk patches. Test: wet/old > dry, tropical > temperate |
| **086** Understory | `shrubLayer`, `saplingLayer`, `understoryLabel`, `layers`; existing shrubs, bramble, berries and young trees | Understory stays its own layer and feeds habitat, cover and gathered goods. Test: layer count and label |
| **087** Herb layer | `herbLayer`, `medicinalHerbs`; herbs, grass and flowers | Food, medicine and pasture depend on the herb layer; `forestGoodsFor()` offers herbs only with real ground cover. Test: herbs/medicine > threshold |
| **088** Root depth | `rootDepth`, `waterUptake` from species traits and moisture | Deep roots lower waterlogging and withstand drought; the values differ per tree type. Test: pine > birch, water uptake 0–1 |
| **089** Litter and humus | `litterQuality`, `humusForm` (`Mull`/`Moder`/`Mor`), `decomposition` | Broadleaf litter forms mull, needle litter mor; decomposition depends on moisture, warmth and conifer share. Test: oak mull, spruce mor, broadleaf > needle |
| **090** Mycorrhizal networks | `mycorrhiza`, `mycorrhizaLabel`; age, humus, moss, genetics and disturbance | Fungal networks improve regeneration, disease resistance and gathering yield; old forests are better connected. Test: old > disturbed, network label |
## 2b. What the player observes and what it does (live proof)

The live proof starts with `Seed 20261123`, temperate, without a save, and plays
through the visible buttons: lumberyard inspector, `THIN NEAREST STAND`,
`GATHER FOREST PRODUCTS`, forest atlas and 4× speed. After three
full years (year 1 → year 4, tick 1,269) the run shows 4,274 forest tiles,
0 untyped tiles, all six management systems, 60 atlas cards and
14 cards with an ecology block. The sample covers 238 stands: coppice 20,
coppice with standards 4, high forest 164, selection forest 1, continuous cover 45, wood pasture 4. The harvest
lowered the stand at the lumberyard from 181 to 171 and put 7 logs plus 3
firewood into the local store (logs 18 → 25); gathering delivered 2 timber, 3 birch
sap, 2 firewood, 2 beech timber, 2 birch timber and 2 mushrooms. The
total stand moved in three years from 637,348 to 630,044 (Pages) and
629,657 (GitHub Pages). At the observed disturbance stand `(87, 38)`
the disturbance age grew from 60 to 600 days, the phase changed from `fresh`
to `recovered` and the seed bank from 48 % to 36 %.

| Point | What the player sees | What he can do | Proven effect |
|---|---|---|---|
| **061** Regional tree-species sets | species chips in the atlas, species in the inspector | harvest a mixed stand | regional species determine timber, mixture and gathered goods |
| **062** Pure to mixed forest | `MIX` value and purity in the atlas | thin | purity/mixture change yield and structure |
| **063** Pioneer species on disturbed ground | pioneer phase and fire stand in the atlas/inspector | visit the disturbed ground | fire stand: 81 % seed bank, pioneer share |
| **064** Climax species in old stands | `PHASE`, pioneer/climax in the atlas | leave the old stand standing | old-growth: 53 % climax share, more mother trees |
| **065** Age classes and stand phases | six phases and rotation | wait or harvest | rotation 19–158 years, phase changes with the stand |
| **066** Deadwood | `Deadwood` and the three fractions in the inspector | leave deadwood standing | 22 % deadwood (9 % standing / 9 % fallen / 4 % stumps); fire load, humus, mycorrhiza and habitat |
| **067** Natural regeneration | `Regeneration`, `Seed source`, rain/germ in the inspector | thin | 57 % seed rain, 66 % germination, 52 % seedlings, 46 % recruitment; the factor runs in the 400-day slices |
| **068** Seed bank after disturbances | `SEED BANK` in the atlas | watch the burned ground | 81 % after fire instead of a lower undisturbed bank |
| **069** Mother trees | `mother trees`/ha in the atlas | leave old trees standing | 26 mother trees/ha across 3 species, higher seed quality |
| **070** Genetic diversity | `GENETICS` in the atlas | keep the mixed stand | 73 % genetic breadth, lower inbreeding risk |
| **071** Regional disease resistance | `SITE FIT`/resistance in the atlas | choose species and site | 61 % resistance modulates the real pest risk |
| **072** Site adaptation | `SITE FIT` in the atlas/inspector | choose a site-appropriate species | 85 % fitness feeds productivity |
| **073** Succession pioneer → climax | phases and `Succession` in the inspector | let three years run | 3 years to year 4 / tick 1,269; observed disturbance 60 → 600 days, phase fresh → recovered |
| **074** Regional disturbance regimes | `REGIME` with fire/wind share, severity, patch and return in the atlas | choose site and stand | fire, wind, ice and water regimes distinguishable; 31 % severity, 2.5 ha patch, 165 years return |
| **075** Wood pasture | `Wood pasture`, `Browse` in the inspector | visit a grazed stand | 32 % browsing pressure, 12 retention trees/ha, slower regeneration |
| **076** Coppice | `Coppice` in the atlas/inspector | thin the young stand | 19-year rotation, 1,121 stools/ha and 124 % regeneration |
| **077** Coppice with standards | `Coppice with standards` in the atlas/inspector | harvest standards/underwood | 34-year rotation, 35 standards/ha, 117 % regeneration |
| **078** High forest | `High forest` in the atlas/inspector | wait for the long rotation | 136-year rotation, 104 % timber factor |
| **079** Selection forest | `Selection forest` in the atlas/inspector | harvest single stems | 90-year rotation, selection flag |
| **080** Continuous cover | `Continuous cover` in the atlas/inspector | leave the permanent stand standing | 125-year rotation, 117 % regeneration |
| **081** Forest edges and ecotones | `EDGE` with mantle width/cover, lianas in the atlas | visit the edge | 16 m mantle, 73 % cover, 76 % edge diversity, more light and gathered goods |
| **082** Light woodland | `LIGHT` = open woodland | visit the open canopy | open stand with 72 % herb layer and 55 % canopy target |
| **083** Canopy gaps | `GAPS` with size, origin and age in the atlas | watch a storm/harvest gap | 86 % gap, `storm / large`, 111 days gap age |
| **084** Lianas | `Liana` with types in the atlas/inspector | visit a wet/tropical stand | 34 % liana cover (ivy, honeysuckle), rattan/willow withies |
| **085** Epiphytes | `epiphyte` with groups in the atlas/inspector | visit a wet stand | 44 % epiphyte cover (moss, lichen, fern, orchid) |
| **086** Understory | `STRUCTURE`/understorey with browse | thin | shrub/sapling layer feeds habitat and 32 % browsing |
| **087** Herb layer | `HERB` with food/medicine/flowering | create light | 63 % herb, 69 % food, 60 % medicine, 58 % flowering |
| **088** Root depth | `Roots`, `Rooting`, `Water uptake` | choose species and moisture | `Deep taproot`, 74 % roots, 70 % water uptake lowers waterlogging |
| **089** Litter and humus | `SOIL` with litter depth, humus depth and decomposition | choose broadleaf/needle stand | mull, 4 cm litter, 7 cm humus, 70 % decomposition raise the mushroom yield |
| **090** Mycorrhizal networks | `MYCORRHIZA` with type, reach and label | leave the old stand standing | `Arbuscular`, 85 % network, 28 m reach; better regeneration/resistance/mushrooms |

The live proof ships as `tests/browser/forest-dynamics-live-proof.mjs` and
writes `artifacts/forest-dynamics-live/forest-dynamics-live.json` plus the
screenshots `forest-atlas-ecology.png` and `forest-dynamics-live.png`. It uses
the same `forestStandAt()` data set as the atlas and the inspector; there is no
test-only forest rule.

## 3a. Game role: what the player does with the 30 points (v3.61.0)

`forestDynamicsFor()` also returns a bounded `working` profile. It
bundles the 30 sub-profiles into values that existing game systems already read:
`timber {sawlog, firewood, specialty, logShare, volume, quality}`,
`forage {mushrooms, herbs, mast, game, honey, berries, fibre}`,
`habitat {score, deadwood, edge, gap, understory, herb, epiphytes, lianas}`,
`water {uptake, retention}` and `products[]`. It is recomputed on every
`forestStandAt()` and never stored.

| Points | Player action | Effect in the existing system |
|---|---|---|
| **061–065** Regional sets, mixture, pioneer/climax, age | put a lumberyard at a stand, thin it or leave it standing | cohorts, purity and age mix determine `sawlog`, `specialty` and `harvestVolume`; climax/mother trees raise mast; old stands raise habitat |
| **066** Deadwood fractions | leave deadwood standing or use it | fallen wood and stumps raise the firewood share, deadwood habitat and cavity trees feed game and insects, decomposition feeds mushrooms |
| **067–070** Regeneration, seed bank, mother trees, genetics | harvest, watch disturbed ground, leave old trees standing | `forestRegrowthFactor()` still reads the regeneration factor; seed quality/mother trees raise mast and regeneration, genetics lowers pest risk |
| **071–072** Disease resistance and site fit | choose species and site | resistance lowers real `pestRisk`, site fit raises `harvestVolume`, productivity and regeneration |
| **073–074** Succession and disturbance regime | let three years run, send a control party | phases and gap age stay the timeline; regime severity raises fire/wind weight and stock loss, refugia lower the spread |
| **075–080** Wood pasture, coppice, coppice with standards, high forest, selection forest and continuous cover | use the lumberyard button | the button is now CUT COPPICE / CUT UNDERWOOD / SELECT FELLING / SINGLE-TREE CUT / POLLARD AND CLEAR / THIN NEAREST STAND; `logShare` splits the cut into logs and firewood, coppice/wood pasture create extra firewood in the lumber camp |
| **081–083** Forest edge, light woodland, canopy gaps | visit the edge or a gap | mantle cover, gap regeneration and herb light raise game, berries, herbs and habitat; gap age stays readable |
| **084–085** Lianas and epiphytes | visit a wet/old stand | lianas deliver willow withies/rattan and fibres, epiphytes moss/lichen/orchids; both raise the habitat score |
| **080–090** Working timber and market | gather, thin, sell or deliver | `volume` scales the lumber batch and thinning, `quality`/`specialty` shorten or lengthen the signature-timber cadence; `logShare` really splits the cut into logs and firewood. `sawlog`/`firewood` are product markers and inputs into quality/logShare; firewood lowers the log share and can unlock extra gathered goods in coppice. Every gathered good has an individual market price or a real consumer (food, medicine, pannage, sawmill) — see 3b. |
| **086–087** Understory and herb layer | thin, create light, gather | shrub/sapling layer feeds game and berries, herb food/medicine/flowering feed herbs, honey and game; browsing slows regeneration |
| **088–090** Roots, litter/humus, mycorrhiza | leave an old, humus-rich stand standing | root depth lowers waterlogging, litter/humus raise water retention and mushroom yield, mycorrhiza type/reach feed mushrooms, regeneration, resistance and insects |

The values are not a parallel economy: timber goes into the same lumber/sawmill/
timber-market path, mast into the same pannage reserve, game into the same herds,
insects into the same colonies and the disturbance into the same succession.

## 3b. Every forest good has a price or a consumer (v3.61.0)

The audit covers all **260** entries in `FOREST_GOODS`, not only the ten
goods of a sample. `forestDeliveryChannel()` distributes them completely:
**62 `wood` · 74 `food` · 18 `medicine` · 106 `gold`**. The test
`tests/systems/forest-goods-economy.test.js` checks one channel,
a positive market price and a visible use text for every ID.

### Price formula

`forestGoodMarketPrice(id)` resolves the base value in this order:

`FOREST_GOOD_PRICE_OVERRIDES` → `BIOME_RESOURCE_BY_ID[alias].tradeValue` →
`FOREST_GOOD_CATEGORY_PRICE[category]` → `0.9`.

The aliases `beeswax→wax`, `truffles→truffle`, `juniper-berries→juniper` and
`reed→reeds` connect forest IDs with existing catalogue values. The price is
capped at a minimum of `0.25` and rounded to two decimals. For
`food` goods the existing food demand
(`state.market.prices.food / 2`, capped at 0.8–1.4) multiplies in, for all goods the
season `[0.94, 1, 1.06, 1.12]`. `forestGoodSaleValue()` pays
`max(1, round(amount × rate))` per good. `DELIVER` pays the 1.5× gold value at
water/river; `SELL` does not grant this river bonus.

### Audit table

| Good / group | Count | Channel | Rate | Concrete game use |
|---|---:|---|---|---|
| `wood`: `timber`, `firewood`, regional timbers | 62 | `wood` | No `SELL` gold; timber is not sold through the forest market. Regional timbers have their separate `timberQuote` in the timber market. | `DELIVER` at the lumberyard: the regional timber ID is kept, generic `timber` → `logs`, `firewood` → `firewood`; a full yard routes the rest into the filtered warehouse chain. Logs → planks/build, firewood → firing. |
| `food` (4), `gather`→food (64), `hunt`→food (5), `mast`→food (1: `hazelnuts`) | 74 | `food` | Override/tradeValue/category (food 1.1, gather 0.9, hunt 1.8, mast 0.7) × food demand (0.8–1.4) × season; sale min. 1G. | `DELIVER` → royal food store; at hazard sites up to 20 % loss through `forestHazard.spoilage`; `SELL` → gold. `hazelnuts` additionally pannage. |
| `medicine` | 18 | `medicine` | Category `medicine` (2.2) or override/tradeValue × season; no food factor. | `DELIVER` → `addMedicineStock()` (healer/`brewMedicine`); `SELL` → gold. |
| `gather`→gold | 27 | `gold` | Override/tradeValue/category `gather` (0.9) × season. | `SELL` or `DELIVER` → gold; at river/water 1.5×. Examples: `herbs`, `lichen`, `bark`, `resin`, `beeswax`, `linden-flower`, `willow-withies`, `salt`. This group is **not** the healer channel. |
| `material` | 28 | `gold` | Category `material` (0.9) or override/tradeValue × season. | `SELL`/`DELIVER` → treasury; no extra construction consumption. |
| `luxury` | 18 | `gold` | Category `luxury` (4.0) or override/tradeValue × season. | `SELL`/`DELIVER` → treasury. |
| `fibre` (9), `resin` (3), `poison` (4) | 16 | `gold` | Category `fibre` 1.0, `resin` 1.8, `poison` 2.5; override/tradeValue first; × season. | `SELL`/`DELIVER` → treasury. |
| `hunt`→gold: `fur`, `hides`, `tanned-fur`, `cured-hides`, `feathers` | 5 | `gold` | Category `hunt` (1.8) or override/tradeValue × season. | `SELL`/`DELIVER` → gold; `PROCESS FOREST HUNT` refines raw goods into `tanned-fur`/`cured-hides` before the sale. |
| `mast`→gold: `acorns`, `beechnuts`, `chestnuts`, `hornbeam-seeds`, `spruce-cones`, `fir-cones`, `pine-cones`, `dwarf-pine-cones`, `larch-cones` | 9 | `gold` | Category `mast` (0.7) or override/tradeValue × season. | First pannage (`FEED STABLE FROM MAST OR HAY`); then `SELL`/`DELIVER` → gold. |
| `fodder`: `hay`, `meadow-grass`, `steppe-grass` | 3 | `gold` | Category `fodder` (0.45) × season. | Pannage reserve; then `SELL`/`DELIVER` → gold. The generic `forestGoodUseLabel()` chip currently names only `market` for fodder. |

The pannage list is not a second data set: `MAST_GOODS` and
`FODDER_GOODS` are derived directly from the categories in `FOREST_GOODS`.
So all ten mast goods — including cones, hazelnuts, hornbeam seed and
larch cones — and all three fodder goods are real reserve as soon as they lie in the
shared gathering ledger. `feedStableFromMast()` takes them in
the same order, mast first, then fodder, until the reserve is full.

### What the buttons pay out

| Action | Visible payout | Limit |
|---|---|---|
| `GATHER FOREST PRODUCTS` | New amounts in the forest-goods ledger; the toast names every amount and, if any, the seasonal bounty. | No direct gold amount: the stock must be delivered, sold or fed. |
| `SELL FOREST GOODS (+NG)` | Gold straight into the treasury; the non-timber stocks fall; toast `SOLD … +N GOLD`. | Only lumberyard/forester, only finished buildings, no timber, no river bonus. |
| `DELIVER FOREST GOODS` | Timber → yard/warehouse, food → royal food store, medicine → healer, market goods → gold; the toast names the target and the amount. | Timber only at the lumberyard; a full yard uses the warehouse chain; food can spoil at a hazard site; gold at water 1.5×. |
| `FEED STABLE FROM MAST OR HAY` | Mast/fodder stock falls; the reserve rises by the fed units (max. 30 days); toast `PANNAGE … DAYS RESERVED`. | One reserve day is used per simulation day; empty mast/fodder stocks refuse. |
| `THIN …` | Removed stand appears as logs and firewood in the yard; the toast names the split. | The output store can refuse the action; no direct gold amount. |
| Lumber-camp production | The batch scales with `volume`; logs go into the yard, regional timbers and, if any, the coppice firewood side yield come on top. | No direct gold amount; the signature timber is taken from the same cut. |

### Working timber: what `WORKING` really changes

`working.timber` is re-derived on every `forestStandAt()` and not
stored. Atlas and inspector show the same values. The real
consumers are:

| Value | Effect in the existing system |
|---|---|
| `volume` (0.80–1.20) | Multiplies the thinning amount (clamp 0.80–1.20) and the lumber-camp batch (clamp 0.85–1.15). The removed stand stays exactly the produced timber amount. |
| `logShare` (0.24–0.92) | Splits the actually removed sawlog stock into logs and firewood: `round(taken × logShare)`, at least 1 log; the rest becomes firewood. |
| `quality` (0–1) | Feeds 65 % into `fineWood`; high values shorten the signature-timber cadence. |
| `specialty` (0–1) | Feeds 35 % into `fineWood` and raises `logShare` slightly; high values also shorten the signature cadence. |
| `sawlog` (0–1) | Product marker (`> 0.25` = sawlogs) and input into `quality`/`logShare`; creates **no** extra yield of its own. |
| `firewood` (0–1) | Product marker (`> 0.25` = firewood); with `coppice`/`coppice-with-standards` and `> 0.45` firewood appears as an extra gathered good. It lowers the log share instead of raising it. |

The signature-timber cadence starts at 5 batches, at a regional timber factor
≥ 1.15 at 4 and ≤ 0.80 at 6. `fineWood = quality × 0.65 + specialty × 0.35`
shortens it below 0.62 by one batch (minimum 3), above 0.35 a coarse stand
lengthens it by one (maximum 7). The signature unit is its own
special-timber yield from the same stand; it removes no extra
stem and does not duplicate the logs batch.

## 3. Real effects

- **Regeneration:** `forestRegrowthFactor()` multiplies the previous
  compaction/browsing protection with `dynamics.regeneration.factor` (0.64–1.40,
  total cap 1.58). The 400-day slice stays unchanged; the ecology runs
  on the same bounded cadence.
- **Timber harvest:** lumber-camp batch and thinning multiply the
  regional timber value with `silviculture.timberFactor` (0.75–1.10) and the
  derived `working.timber.volume` (thinning 0.80–1.20; lumber batch
  0.85–1.15). The thinning splits the
  actually removed stand through `logShare` into logs and firewood; a
  coppice/coppice-with-standards/wood-pasture camp also creates a bounded
  firewood side yield. The lumber cache stores `timberFactor`, `system` and the
  bounded `working` profile for this; `quality` and
  `specialty` change the signature-timber cadence without doubling the cut.
- **Gathering:** herbs, mushrooms, moss/lichen, willow withies/rattan and orchids
  appear only when the derived structure carries them; `forestGoodsFor()`
  now also multiplies the abundance with the matching
  `working` factor (timber, mast, mushrooms, herbs, honey, berries, fibres, game).
  `medicinalHerbs` feeds the herb yield, `decomposition` the mushroom yield,
  mother trees/age the mast. The lumberyard gathers the same products through the
  visible button; a timber product always stays in the selection.
- **Pannage:** more mast from old, mast-bearing stands fills the same
  `FEED STABLE FROM MAST OR HAY` reserve; there is no new currency.
- **Game and insects:** `working.habitat` from deadwood, cavities, edge, gap,
  understory, herb and epiphytes raises the preference and with it the real
  herd capacity; fallen/standing deadwood, stumps, cavities, litter and
  mycorrhiza change the capacity of the stored insect colonies.
- **Disturbance:** regime severity and refugia change weight, stock loss and
  spread of the existing fire/wind/beetle succession.
- **Soil and water:** `waterUptake` lowers the derived waterlogging of the
  stand (instead of only being shown); `rootDepth` stays the root value.
  `gapAge` now has a real age from stand age, gap and succession age even without
  an active disturbance record; old forests carry older gaps.
- **Traits:** `fire` feeds into the seed bank after fire, `coppice` into the
  regeneration factor of coppice and coppice with standards. The other 12 traits were
  already wired through fitness, risk, structure or yield.
- **Hazards:** fire risk, pest risk and wind exposure are modulated with the
  species-specific deviations; in addition a high regime severity strengthens the
  fire/wind weights and a high refugium lowers the spread risk. The values stay
  bounded to 0–1.
- **Productivity:** site fit feeds into the existing productivity at 0.86–1.06;
  no new economy.
- **Presentation:** the atlas shows a real 19-cell ecology block per present type;
  the SYSTEM line names rotation, timber factor and retention, the separate
  WORKING line shows sawlog, firewood, specialty, quality, log share and volume.
  Every goods chip names its use. The inspector prints the same working line plus
  mushrooms, herbs, mast, game, honey, berries, fibres and habitat, and a
  forest-goods line with price and use. The ecology block itself shows mixture,
  age cohorts, phase, pioneer/climax, seed bank, regeneration niche, genetics,
  site fit, system/retention, regime/severity/return, deadwood fractions,
  soil/litter/humus, mycorrhiza type/reach, structure, edge, light, gaps and herb
  layer. The detail lines wrap so that long values stay readable. A visible
  silviculture summary names all six systems with their sample count; so even a
  rare stand such as coppice can be found. The inspector prints the same values.
  At close zoom the renderer draws lianas and epiphytes from
  `stand.dynamics.structure`.

## 4. Save and performance contract

- **No save field.** `dynamics` is recomputed on every `forestStandAt()`.
  Old saves stay valid without migration.
- **No second stand.** The 60 regional species are blended into the existing
  `species` list; `pickSpecies`, `mixture`, `meta` and the renderer keep reading
  the same source.
- **Bounded work.** The computation is O(species per tile) without a
  neighbour scan, without a per-tick loop and without allocation per tree. Lianas and
  epiphytes cost only a few strokes at close zoom.
- **Determinism.** The same tile, the same seed and the same context deliver
  the same data set; the test replays `stand.dynamics` depth-equal.

## 5. Tests

- `tests/world/forest-dynamics.test.js` — trait matrix, all 30 points,
  mixture classes, real regional species, phases, seed bank, genetics,
  site fit, disturbance regimes, all six systems, structure, soil and the
  shared use by stand/node/regeneration/goods.
- `tests/world/forest-ecology.test.js` — existing stand, species, age,
  mixture and survey gates plus proof that the working profile really changes mast,
  mushrooms and timber abundance.
- `tests/world/forest-pressure.test.js` — compaction and browsing still slow
  regeneration.
- `tests/systems/forest-gathering.test.js` — real stand dynamics in the
  gathering result, season, bounty, thinning and the split of a
  coppice cut into logs and firewood.
-   `tests/presentation/forest-atlas.test.js` — 60 cards, 19-cell ecology block,
  all six systems, cohort, rain, deadwood, edge, herb and
  sawlog/firewood lines.
- `tests/systems/forest-fauna.test.js` and `forest-insects.test.js` —
  deadwood/cavities/edge/herb raise the real herd preference; fallen wood,
  stumps, litter and mycorrhiza raise the insect capacity, resistance lowers
  the beetle habitat value.
- `tests/systems/forest-succession.test.js` — regime severity and refugia
  change disturbance weight and spread.
- `tests/browser/regional-forest-reference.mjs` — tropical atlas reference with
  regime, water uptake, decomposition, gap age and medicine line.
- `tests/browser/forest-dynamics-live-proof.mjs` — fresh player, lumberyard,
  harvest, gathering, 14 atlas ecology cards, three years of fast-forward and all 30
  observations.
- `tests/world/regional-forests.test.js` — 60 site windows, 9-climate scan,
  transitions, save roundtrip.

## 6. Verification

As of 2026-11-25: **1,468/1,468 tests** green. The deterministic
25-year campaign runs **10,040 ticks** in **21,850 ms** (**1.314 ms/tick**),
64 residents, all 13 ambitions, all requirements true, **3,507 forest tiles**,
**0 untyped**, 20 real fuel-backfill orders (max. 1 per phase), no game
over. The tropical browser reference sees **9,526 forest tiles**, **0 untyped**,
**60 atlas cards**, **18 timber-market rows**, three different rendered
stands, the 19-cell ecology block and the liana/epiphyte line, without
console or page errors. The new player live proof plays **4,274
forest tiles**, **238 stands**, **60 atlas cards**, **14 ecology cards**, three
years and all 30 points without page, console or network errors;
harvest, gathering, thinning, succession and all six systems are proven in it.
The thinning click delivers **7 logs + 3 firewood** (stock 181 →
171), the gathering click **2 timber, 3 birch sap, 2 firewood, 2 beech timber,
2 birch timber and 2 mushrooms**. The visible sale raises the treasury from
**101 to 107 gold** (+6 for 3 birch sap and 2 mushrooms), the delivery brings
**6 logs and 2 firewood** into yard/warehouse and empties the timber ledger; the
final stock is **630,044** (Pages) and **629,657** (GitHub Pages). The working line shows sawlog, firewood, quality, log share, mushrooms, mast, game and habitat in each of the 12
atlas samples.
The spec audit reports **1,616/1,618 implemented** in 38 sections; only 4.0.1 and 4.0.6 remain
open. The production deploy builds the tested
code state; both hosts are then checked against the same live proof.
