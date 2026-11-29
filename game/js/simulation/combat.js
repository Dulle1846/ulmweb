// Spatially indexed combat: local target selection avoids all-pairs scans.
import { TYPE } from "../core/types.js";
import { state } from "../core/state.js";
import { queueParticle,queueFloater,queueMessage } from "../core/presentation-effects.js";
import { rand as seededRand } from "../core/random.js";
import { getRaidDamageMultiplier } from "../systems/rooms.js";
import { getCourtModifiers } from "../systems/court.js";
import { getNobilityDefenseMultiplier } from "../systems/nobility.js";
import { getEspionageWarModifiers } from "../systems/espionage.js";
import { getSoldierPower,getSoldierArmor,recordMilitaryVictory,recordMilitaryWound,recordMilitaryCasualty } from "../systems/military.js";
import { getJungleTacticsAt, getMountainTacticsAt, getVolcanoTacticsAt } from "../systems/resource-geography.js";
import { waterCombatFactorAt } from "../systems/water.js";
import { holdEndlessKeep, isEndlessEnabled } from "../systems/endless.js";
import { getBiomeCombatModifiersAt, getSpecialBiomeInfluence } from "../systems/special-biome-couplings.js";
const rand=(min,max)=>seededRand(min,max,"combat");

const CELL=8;
const TILE_SIZE=48;
// A guard or knight must close to melee range, like the raiders do. Only
// archers and towers may strike across the seven-tile local search radius.
// Treating every defender as ranged let a levy volley kill raiders before
// cover, retaliation or the local bonus could ever matter in a real raid.
const DEFENDER_REACH=Object.freeze({
 [TYPE.GUARD]:1.8,
 [TYPE.KNIGHT]:2.2,
 [TYPE.ARCHER]:7,
 [TYPE.TOWER]:7,
});
function key(x,y){return Math.floor(x/CELL)+":"+Math.floor(y/CELL);}
function indexEntities(entities){
 const buckets=new Map();
 for(const entity of entities){
  const k=key(entity.x,entity.y);
  if(!buckets.has(k))buckets.set(k,[]);
  buckets.get(k).push(entity);
 }
 return buckets;
}
function nearestFromBuckets(x,y,buckets,radius,accept=()=>true){
 const minX=Math.floor((x-radius)/CELL),maxX=Math.floor((x+radius)/CELL);
 const minY=Math.floor((y-radius)/CELL),maxY=Math.floor((y+radius)/CELL);
 let nearest=null,best=radius*radius;
 for(let bx=minX;bx<=maxX;bx++)for(let by=minY;by<=maxY;by++){
  const local=buckets.get(bx+":"+by)||[];
  for(const candidate of local){
   if(candidate.dead||!accept(candidate))continue;
   const dx=candidate.x-x,dy=candidate.y-y,d=dx*dx+dy*dy;
   if(d<best){best=d;nearest=candidate;}
  }
 }
 return nearest;
}
export function updateCombat(){
 const enemies=state.entities.filter(e=>!e.dead&&e.isEnemy());
 if(!enemies.length)return;
 const raidDamageMultiplier=getRaidDamageMultiplier();
 const readiness=Math.max(1,Math.min(1.25,Number(getCourtModifiers().militaryReadiness)||1));
 // Loyal noble houses put their retainers on the walls. The multiplier is
 // cached by the annual noble audit; combat only reads one bounded number.
 const nobleDefense=getNobilityDefenseMultiplier();
 // A paid Whisper Court warns the garrison of raids before they land. The
 // reading is one bounded number, refreshed by the annual audit.
 const espionageWarning=getEspionageWarModifiers().raidDamageFactor;
 const biomeMilitary=getSpecialBiomeInfluence().military;
 const defenders=state.entities.filter(e=>!e.dead&&[TYPE.GUARD,TYPE.KNIGHT,TYPE.ARCHER,TYPE.TOWER].includes(e.type));
 // Curtain walls are cover, not archers: raiders must breach a nearby wall
 // before they can reach what stands behind it, and the wall never shoots.
 // Finished walls only; a site under construction offers no protection.
 const walls=state.entities.filter(e=>!e.dead&&e.type===TYPE.WALL&&(!e.construction||Number(e.construction.stage)>=3));
  const enemyBuckets=indexEntities(enemies),defenderBuckets=indexEntities(defenders),wallBuckets=indexEntities(walls);
 const keep=state.entities.find(e=>!e.dead&&e.type===TYPE.KEEP)||null;
 const tick=state.tick;
 for(const enemy of enemies){
  if(enemy.dead)continue;
  const nearby=nearestFromBuckets(enemy.x,enemy.y,defenderBuckets,32);
  // A standing levy still draws the first blow. Otherwise a finished wall
  // within striking distance intercepts the raid before the keep or a villager.
  const wall=nearestFromBuckets(enemy.x,enemy.y,wallBuckets,3.2);
  const target=nearby||wall||keep;
  if(!target)continue;
  const dx=target.x-enemy.x,dy=target.y-enemy.y,dist=Math.hypot(dx,dy);
  const jungle=getJungleTacticsAt(enemy.x,enemy.y);
  const mountain=getMountainTacticsAt(enemy.x,enemy.y);
  const volcano=getVolcanoTacticsAt(enemy.x,enemy.y);
  const jungleSpeed=jungle?Math.max(.42,1/(Number(jungle.movementFactor)||1)):1;
  // A mountain is not a flat raid lane. The same slope, snow and bridge state
  // that prices villager travel also decides how fast a raider can climb.
  const mountainSpeed=mountain?Math.max(.38,Number(mountain.movementFactor)||1):1;
  // Ash, clinker and glowing lava slow an approach exactly as they slow a
  // villager. The profile is cached per tile, not recomputed per frame.
  const volcanoSpeed=volcano?Math.max(.34,Number(volcano.movementFactor)||1):1;
  // 1.5: a ford, a bridge-less bank, a swamp or unsafe ice actually slows an
  // approach. The read is one typed-grid lookup plus the derived works lattice.
  const waterSpeed=Math.max(.58,waterCombatFactorAt(enemy.x,enemy.y));
  // One cached profile plus one atlas byte per raider. Blight and ash bleed
  // attackers without adding a region scan to the combat tick.
  const enemyBiome=getBiomeCombatModifiersAt(enemy.x,enemy.y);
  if(enemyBiome.enemyAttrition>0&&tick%37===0){
   const attrition=Math.max(1,Math.round(enemyBiome.enemyAttrition+biomeMilitary.enemyAttrition*0.35));
   enemy.hp-=attrition;
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-16,"BIOME","#a7c86a");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(enemy.dead)continue;
  if(dist>1.8){enemy.x+=Math.sign(dx)*0.065*jungleSpeed*mountainSpeed*volcanoSpeed*waterSpeed;enemy.y+=Math.sign(dy)*0.065*jungleSpeed*mountainSpeed*volcanoSpeed*waterSpeed;}
  // Avalanche and supply attrition are battlefield events, not a stat on a
  // survey card. They use the seeded combat stream so replays stay identical.
  if(mountain&&tick%31===0&&rand(0,1)<Math.min(.26,(Number(mountain.avalanche)||0)*.16)){
   enemy.hp-=Math.max(2,Math.round(4+(Number(mountain.avalanche)||0)*10));
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-14,"AVALANCHE","#dbeafe");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(!enemy.dead&&mountain&&tick%47===0&&(Number(mountain.supply)||0)>.62){
   enemy.hp-=1;
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-12,"SUPPLY","#fbbf24");
   if(enemy.hp<=0)enemy.dead=true;
  }
  // Volcanic gas, rockfall and a lava front are battlefield events, not just
  // survey values. The seeded combat stream keeps replays deterministic.
  if(!enemy.dead&&volcano&&tick%29===0&&rand(0,1)<Math.min(.26,(Number(volcano.toxicGas)||0)*.2)){
   enemy.hp-=Math.max(1,Math.round(2+(Number(volcano.toxicGas)||0)*7));
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-14,"VOLCANIC GAS","#c4b5fd");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(!enemy.dead&&volcano&&tick%41===0&&rand(0,1)<Math.min(.24,(Number(volcano.rockfall)||0)*.18)){
   enemy.hp-=Math.max(2,Math.round(4+(Number(volcano.rockfall)||0)*9));
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-8,"ROCKFALL","#d6d3d1");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(enemy.dead)continue;
  // Dense jungle turns an approach into an ambush lane. The roll uses the
  // existing seeded combat stream, so the same realm still replays identically.
  if(jungle&&tick%23===0&&rand(0,1)<Math.min(.42,Number(jungle.ambushChance)||0)){
   const hit=Math.max(1,Math.round(5+Number(jungle.guerrillaBonus||0)*12));
   enemy.hp-=hit;
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE,"AMBUSH","#a3e635");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(jungle&&tick%37===0&&Number(jungle.supplyFactor||1)<.72){
   enemy.hp-=1;
   // Supply attrition is a visible battlefield event, not a silent stat.
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-12,"SUPPLY","#fbbf24");
   if(enemy.hp<=0)enemy.dead=true;
  }
  if(enemy.dead)continue;
  if(dist<=1.8&&tick%13===0){
   const baseDamage=enemy.type===TYPE.TROLL?32:13;
   // Masonry absorbs most of a blow; a wall is cover, not a thin wooden target.
   const armor=target.type===TYPE.WALL?.62:getSoldierArmor(target);
   // A defender standing in the jungle gets real cover. Local levies know the
   // trails and use the ambush lanes; a foreign raider does not.
   const cover=getJungleTacticsAt(target.x,target.y);
   const mountain=getMountainTacticsAt(target.x,target.y);
   const volcano=getVolcanoTacticsAt(target.x,target.y);
   const localDefender=Boolean(target.military&&target.military.origin==="levy");
   const coverMultiplier=cover?1-Math.min(.32,(Number(cover.defenceBonus)||0)*.35+(localDefender?(Number(cover.localAdvantage)||0)*.08:0)):1;
   // Height, broken ground and a fortified pass are a real defensive
   // multiplier. It is capped so a raid can still hurt a mountain realm.
   const heightMultiplier=mountain?1-Math.min(.24,(Number(mountain.defenceBonus)||0)*.24+(localDefender?.04:0)):1;
   // Crater rims and obsidian ridges give the defender cover, but never make
   // the realm immune. The same volcano profile prices both sides.
   const volcanoMultiplier=volcano?1-Math.min(.22,(Number(volcano.defenceBonus)||0)*.22+(localDefender?.04:0)):1;
   const targetBiome=getBiomeCombatModifiersAt(target.x,target.y);
   const biomeCover=1-Math.min(.30,targetBiome.defenderCover+biomeMilitary.defenderCover);
   const biomeDefense=Math.max(1,targetBiome.defenderPower+biomeMilitary.defenderPower-1);
   target.hp-=Math.max(1,Math.round(baseDamage*raidDamageMultiplier*espionageWarning/(readiness*nobleDefense)*(1-armor)*coverMultiplier*heightMultiplier*volcanoMultiplier*biomeCover/biomeDefense));
   queueParticle(target.x*TILE_SIZE+rand(-10,10),target.y*TILE_SIZE-10,"#f43f5e",18,rand(-3,3),rand(-4,-1));
   if(target.type===TYPE.WALL&&tick%39===0)queueFloater(target.x*TILE_SIZE,target.y*TILE_SIZE-14,"WALL HIT","#cbd5e1");
   if(target.hp<=0){
    if(target.type===TYPE.KEEP&&isEndlessEnabled()){
     holdEndlessKeep(target);
     queueMessage("THE KEEP HOLDS","THE CROWN WILL REBUILD",5000);
    }else{
     if(!target.isKing&&!target.isBuilding?.())recordMilitaryCasualty(target,"raid");
     target.dead=true;
     if(target.type===TYPE.WALL){
      queueFloater(target.x*TILE_SIZE,target.y*TILE_SIZE-16,"BREACH","#fda4af");
      queueMessage("WALL BREACHED","RAIDERS ARE THROUGH",3200);
     }
     if(target.type===TYPE.KEEP){state.gameOver=true;queueMessage("THE REALM FELL","THE KEEP WAS DESTROYED",5000);}
    }
   }else if(!target.isKing&&getSoldierPower(target)>0&&target.hp/target.maxHp<0.55&&rand(0,1)<Math.max(.05,0.22*(1-targetBiome.casualtyReduction-biomeMilitary.casualtyReduction))){
    recordMilitaryWound(target);
   }
  }
  // A raid crossing prepared ground can trigger a trap. It used to remove
  // health without any battlefield feedback; keep the existing damage but
  // make the cause visible next to the raider.
  if(rand(0,1)<0.02){
   enemy.hp-=22;
   queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE-8,"TRAP","#fb923c");
   if(enemy.hp<=0)enemy.dead=true;
  }
 }
 for(const defender of defenders){
  if(defender.dead)continue;
  const reach=DEFENDER_REACH[defender.type]||1.8;
  const enemy=nearestFromBuckets(defender.x,defender.y,enemyBuckets,reach);
  if(!enemy)continue;
  if(tick%(defender.type===TYPE.ARCHER?22:14)!==0)continue;
  const namedPower=getSoldierPower(defender);
  const basePower=namedPower>0?namedPower:(defender.type===TYPE.KNIGHT?34:18);
  const jungleDefence=getJungleTacticsAt(defender.x,defender.y);
  const mountainDefence=getMountainTacticsAt(defender.x,defender.y);
  const volcanoDefence=getVolcanoTacticsAt(defender.x,defender.y);
  const local=Boolean(defender.military&&defender.military.origin==="levy");
  const junglePower=jungleDefence?1+Math.min(.38,(Number(jungleDefence.guerrillaBonus)||0)*.3
      +(local?(Number(jungleDefence.localAdvantage)||0)*.12:0)):1;
  // Local levies and veteran garrison know where to place a foot, when a snow
  // slab moves and how to hold a pass. This is the mountain-experience bonus.
  const veteran=defender.military?.rank==="veteran"||defender.military?.rank==="elite";
  const mountainPower=mountainDefence?1+Math.min(.26,(Number(mountainDefence.mountainExperience)||0)*.24
      +(local?.06:0)+(veteran?.06:0)):1;
  // Local levies know the safe lava margins and read the warning bell. The
  // bonus stays small and bounded.
  const volcanoPower=volcanoDefence?1+Math.min(.22,(Number(volcanoDefence.volcanicExperience)||0)*.22
      +(local?.05:0)+(veteran?.04:0)):1;
  const defenderBiome=getBiomeCombatModifiersAt(defender.x,defender.y);
  const biomePower=Math.max(1,defenderBiome.defenderPower+biomeMilitary.defenderPower-1);
  enemy.hp-=Math.max(1,Math.round(basePower*readiness*(1+(nobleDefense-1)*0.6)*junglePower*mountainPower*volcanoPower*biomePower));
  queueParticle(enemy.x*TILE_SIZE+12,enemy.y*TILE_SIZE-18,"#fde047",22,rand(-1,4),-3);
  if(enemy.hp<=0){enemy.dead=true;if(namedPower>0)recordMilitaryVictory(defender);queueFloater(enemy.x*TILE_SIZE,enemy.y*TILE_SIZE,"SLAIN","#eab308");}
 }
}
