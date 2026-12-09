# Forest war, diplomacy, borders and strategy · 1.2.23.1.211–240

**Status:** implemented, wired and checked as a player run (v3.83.1)
**Data model:** `js/world/forest-warfare.js`
**Runtime:** `js/systems/forest-warfare.js`
**Border protection:** `js/world/sacred-groves.js` (also reads shared preserves)
**Browser reference:** `npm run test:forest-war-ui`
**Yearly pass:** `updateForestWarfare()` in `js/simulation/simulation.js`

The thirty points are **one war and diplomacy layer over the existing forest**,
not a second campaign, province or economy simulator. Each of the four
neighbouring fronts has its own regional forest profile, derived
deterministically from the sixty existing `REGIONAL_FOREST_TYPES`. The same
world, the same region and the same type always give the same sight lines,
movement costs, ambush values, elephants, ship and siege timber qualities,
smuggler paths and recovery years. Old saves load unchanged; all new fields sit
additively under `state.economy.productionChains.forestWarfare` and are
normalised on first access.

## The core idea

A forest is not scenery for a fight. It decides **who can take the fight**:

- **Sight** – dense forest shortens the sight line. The value lowers your own
  coordination in battle and makes an ambush more likely.
- **Movement** – undergrowth, swamp, snow and monsoon slow a column. The road
  state and the season change the factor; a closed road still exists but
  carries fewer troops and less trade.
- **Cavalry** – the regional cavalry resistance plus every felled abatis row
  presses down the fighting power of mounted enemies.
- **Elephants** – only tropical and savanna fronts can feed them. In any other
  forest the action is refused with the terrain reason.
- **Timber** – siege material and shipbuilding timber are separate, capped
  reserves. Siege material is spent in war; ship timber becomes a real hull
  each year.
- **People** – settlers, rebels, refugees, partisans and deportees are named,
  bounded quantities. They change control, morale, legitimacy and the yearly
  provincial balance.

## The player path

1. **Read the front.** The Forest Atlas shows the **Forest War** section under
   the culture part: four fronts, regional war tradition, control, relation,
   trust, fear, war weariness, all tactical factors, the four seasons of the
   forest road and the open scars.
2. **Build the border.** `BORDER POST` (10 wood, 6 gold) raises control of the
   real province and lowers border pressure. `STRENGTHEN WATCH` (8 gold,
   2 food) improves detection. `RECRUIT SCOUTS` (6 gold, 3 food) brings
   regional knowledge, a better ambush and less smuggling.
3. **Open the road.** `OPEN FOREST ROAD` (12 wood, 4 stone, 8 gold) raises the
   road tier. Each tier improves movement and trade; the season decides
   whether the road is actually open.
4. **Wage war.** `LAY AMBUSH` needs war, cover and scouts.
   `FIGHT FOREST BATTLE` counts real soldiers, sight, movement, cavalry, maps,
   abatis and elephants. Wounded and fallen are entered in the same soldier
   records the military panel reads.
5. **Manage material.** `CUT SIEGE TIMBER` (15 wood) fills the siege reserve;
   `PRESS SIEGE` spends ten units and lowers garrison and control.
   `RESERVE SHIP TIMBER` (12 wood, 4 gold) fills the mast reserve; twelve
   units become a real hull in the yearly pass.
6. **Use the terrain.** `MUSTER ELEPHANTS`, `FELL ABATIS`, `RAISE PARTISANS`,
   `SET WAR FIRE`, `BURN FOR FIELDS`, `DEPORT WOODLANDERS` and
   `LEVY TIMBER QUOTA` reach into terrain, people and stores.
7. **Trade and pressure.** `OPEN FOREST ROUTE`, `RUN SMUGGLING`, an embargo on
   timber, resin or medicine, and customs rates of 0, 5, 10 or 15 percent
   create real gold, a real relation and a real risk.
8. **Secure the peace.** `SIGN BORDER TREATY` (8 gold) forbids ambush, war fire
   and partisans for eight years. `CREATE JOINT PRESERVE` (12 gold) marks a
   real forest tile that the shared grove protection shields from every axe.
9. **People and forest.** `RECOGNISE WOODLAND RIGHTS`,
   `PRESS SETTLER CLAIMS`, `COLONISE WOODLAND`, `SUPPRESS RESISTANCE`,
   `SETTLE REFUGEES`, `FOUND MILITARY COLONY`, `CLEAR REBEL CAMP` and
   `FUND WAR ECOLOGY` change province, people and forest for the long term.

## The thirty points

| Point | Implementation | Live consumer |
| --- | --- | --- |
| 211 Forests as borders | Each front gets its regional war profile from one of the sixty forest types: border terrain, cover, sight, movement and cavalry. | Four fronts, province control, battle, ambush |
| 212 Border posts and forest watches | Post and watch are paid, bounded upgrade tiers; they raise province control and lower border pressure. | `raiseBorderPost`, `strengthenForestWatch`, world map |
| 213 Forest roads with seasons | Three road tiers; each season has an open or closed state with a regional reason. | Movement, trade, route yield |
| 214 Ambushes | An ambush needs war, cover, scouts and food; it strengthens the next battle and is spent doing so. | `layForestAmbush`, `fightForestBattle` |
| 215 Scouts | Scouts are bounded per front and improve ambush, sight and smuggling defence. | `recruitForestScouts`, modifiers |
| 216 Forest battle | The battle counts sight, movement, cavalry, maps, abatis, elephants, partisans and morale; it wounds real soldiers. | `fightForestBattle`, military, province |
| 217 Siege material | Timber becomes a capped reserve; the assault spends it and lowers garrison and control. | `cutSiegeTimber`, `pressForestSiege` |
| 218 Shipbuilding timber | Mast and keel timber is its own reserve; twelve units become a real fleet hull. | `reserveShipTimber`, yearly pass, `state.military.ships` |
| 219 War elephants | Only tropical and savanna fronts can muster elephants; they cost food each year. | `musterWarElephants`, battle, yearly pass |
| 220 Cavalry obstacles | Regional cavalry brake plus three abatis rows; each row costs wood and food. | `fellAbatis`, battle |
| 221 Partisans | Partisans only rise in war at a contested front and take control from the enemy each year. | `raiseForestPartisans`, yearly pass |
| 222 Forest fires as a weapon | War fire uses the real controlled burn, lowers enemy control and leaves a scar. | `setWarFire`, succession, scars |
| 223 Slash and burn | Slash and burn gains food and settlers, costs a real forest fire and creates resistance. | `burnForFields`, food, settlers, scars |
| 224 Deportation | Deportation lowers rebels and settler pressure, costs legitimacy and morale, and creates refugees. | `deportWoodlanders` |
| 225 Timber quotas | A yearly quota spends wood and food and delivers gold and siege material. | `levyTimberQuota` |
| 226 Embargo | An embargo on timber, resin or medicine ends the trade agreement and shifts relation and fear. | `setForestEmbargo`, diplomacy |
| 227 Forest trade routes | A route costs wood and gold and pays gold each year; yield reads road tier and season. | `openForestTradeRoute`, yearly pass |
| 228 Customs | Four customs rates create yearly gold but raise smuggling risk and cooling. | `setForestCustoms`, yearly pass |
| 229 Smuggling | Hidden forest paths allow a yearly smuggling run with risk, gold and loss of relation. | `runForestSmuggling` |
| 230 War maps | Maps cost gold and research, improve sight and ambush defence, and count as a military secret. | `commissionWarMaps` |
| 231 Border treaty | A treaty costs gold, raises relation and trust, and locks the aggressive forest actions for eight years. | `signBorderTreaty`, yearly pass |
| 232 Joint preserve | A preserve needs a treaty and a real forest tile; the grove protection refuses every axe there. | `createJointPreserve`, `sacredGroveTileAt` |
| 233 Indigenous community rights | A charter costs gold, raises legitimacy and morale, lowers rebels and dampens timber felling. | `recognizeWoodlandRights`, modifiers |
| 234 Settler pressure | Settler claims cost food and clear a real forest tile each year; resistance grows from the third claim. | `pressSettlerClaims`, yearly pass |
| 235 Colonisation | Three claims and a real price transfer the province to the crown and create rebels and refugees. | `colonizeWoodland`, world map |
| 236 Resistance | Resistance is a named camp value; suppression costs gold, food, morale and legitimacy. | `suppressForestResistance` |
| 237 Forest refugees | Refugees come from war, fire, deportation and colonisation; settling them costs food and wood. | `settleForestRefugees`, yearly pass |
| 238 Military colonies | A military colony costs wood, stone and gold, gives control and garrison, and eats food each year. | `foundMilitaryColony` |
| 239 Rebel refuge | A rebel camp needs a soldier and food to clear; success and wounds are deterministic. | `clearRebelCamp` |
| 240 Ecological war aftermath | Every scar stores tile, year and severity; the yearly pass heals it over the regional recovery years. | Scars, `fundWarEcologyRecovery`, forest stock |

## State and limits

```js
state.economy.productionChains.forestWarfare = {
  version: 1,
  fronts: [{
    realmId, provinceId,
    posts, watch, road, scouts, abatis, elephants, partisans,
    siegeMaterial, shipTimber, maps, rights,
    treaty, preserve, embargo, customs, route,
    settlers, colony, rebels, refugees, deportations,
    scars[12], battles, victories, warYears, pressure,
    postYear, watchYear, roadYear, scoutYear, abatisYear,
    elephantYear, partisanYear, ambushYear, battleYear,
    fireYear, burnYear, deportYear, quotaYear, smuggleYear,
    settlerYear, suppressYear, refugeeYear, clearCampYear,
    recoveryYear, lastActionYear
  }],
  history[24], totals, lastUpdateYear, revision
}
```

- **No per-frame cost.** The war council runs once a year in the existing
  yearly pass. It reads at most four fronts, at most twelve scars per front,
  and writes the existing province, diplomacy and military structure. There is
  no daily or per-frame scan.
- **No second war.** The battle is a bounded resolution with real soldiers; it
  creates no new army, no new unit and no second map. Provinces, owners and
  garrisons stay the existing world-map records.
- **No second trade.** Routes, customs and smuggling write gold and relation
  into the same resource and diplomacy paths. An embargo ends the existing
  trade agreement.
- **No second forest.** War fire and slash and burn call the existing
  controlled burn. Scars change the real `forestStock` and heal through the
  yearly check. A joint preserve is read by the existing grove protection.
- **Save compatibility.** Missing fronts, old ledgers and damaged values are
  normalised to safe defaults. All fields are additive; the culture schema
  stays unchanged.

## Verification (v3.83.1)

- `node --test tests/systems/forest-warfare.test.js` — 15/15 green: 30 points,
  60 war profiles, border post/watch/scouts, seasonal roads, ambush and battle
  with real soldiers, siege and shipbuilding timber, elephant and terrain
  locks, embargo/route/customs/smuggling, treaty and joint preserve,
  rights/settlers/colonisation, deportation/refugees/military colony, war
  fire/slash and burn/scars, the yearly idempotent pass, old-save
  normalisation and the atlas summary.
- `npm test` — full run, see the release changelog.
- `npm run test:campaign` — 25 years, `ok: true`.
- `npm run spec:audit` — section `1.2.23.1.211–240` with 30/30.
- `npm run test:forest-war-ui` — real Chromium reference: four fronts, the
  30-point field guide, border post, watch, scouts, road, declaration of war,
  ambush, battle, embargo, customs, joint preserve, settlers and the yearly
  pass. The system test covers save normalisation.
- **Live finding 3.83.1.** The atlas offered war fire at Ironvale although no
  mature, unbroken stand was in reach. `findBurnableForestTile` is now the only
  source for the burnability check; availability and
  `controlledBurnNearestForestTile` call the same function. The Chromium player
  run picks the first front that really offers fire, sets war fire, wins a
  battle, musters elephants and compares scars, stores and grove protection
  after two real export/import rounds. The same run checks saving and loading
  on both production hosts.

## Known limits

- The four fronts are the four existing diplomatic realms. There is no free
  conquest of arbitrary world tiles; colonisation transfers the existing
  frontier province.
- A battle is a yearly, deterministic resolution, not a real-time campaign. It
  reads the existing soldiers and writes the same wounded/fallen records.
- The joint preserve protects one tile per front. That is a deliberate limit so
  the atlas and the grove protection stay readable.
- The 60-year soak stays reserved for the nightly workflow.
