// ═══════════════════════════════════════════════════════════════
//  VILLAGERS — AI, daily routine, flight, movement
// ═══════════════════════════════════════════════════════════════

import {
    UNIT_SPEED, WANDER_RADIUS, ROUTINE, BUILDING_SIZE,
    FLEE_DISTANCE, FLEE_SPEED_MULT,
} from '../core/config.js';
import { TYPE } from '../core/types.js';
import { state } from '../core/state.js';
import { getEntitiesOfType } from '../world/entities.js';
import { isWaterAt, worldWidth, worldHeight } from '../world/world.js';
import { frontierEnabled, FRONTIER_LIMIT } from '../world/frontier.js';
import { recordResourceMovement } from '../systems/goods-book.js';
import { addResource } from '../systems/resources.js';
import { distance } from '../core/utils.js';
import { rand as seededRand } from '../core/random.js';
const rand=(min,max)=>seededRand(min,max,"villagers");
import { BUILDING_WORKFORCE } from '../systems/economy.js';
import { getRoadSpeedMultiplier,getRoadTravelCost } from '../systems/roads.js';
import { getForestMovementFactorAt } from '../systems/resource-geography.js';
import { skillForJob } from '../systems/skills.js';
import { getHazardMovementFactor } from '../systems/hazard-modifiers.js';
import { isHazardTileBlocked } from '../systems/hazard-scars.js';
import { waterTravelCostAt } from '../systems/water.js';
import { tileId } from '../world/coordinates.js';
import { findChunkRoute } from './chunk-navigation.js';

const MOVING_TYPES = new Set([
    TYPE.VILLAGER, TYPE.GUARD, TYPE.ARCHER, TYPE.KNIGHT, TYPE.PRIEST,
]);
const LEISURE_TYPES = new Set([TYPE.TAVERN, TYPE.MARKET, TYPE.TEMPLE, TYPE.WELL, TYPE.SHRINE]);

const blockedBuildingTiles=new Set();
// Frontier buildings live outside the dense legacy grid. Keep their blocked
// tiles in a sparse signed-coordinate set so a building on the far side of a
// chunk border blocks walkers and routers without colliding with legacy keys.
const frontierBlockedBuildingTiles=new Set();
// Read once per simulation tick; extreme weather slows every journey by the
// same bounded factor. Calm weather leaves it at exactly 1.
let hazardTravelFactor=1;
let blockedTileWorldWidth=0;
let blockedTileWorldHeight=0;
let blockedEntityCount=-1,blockedWorldSeed=-1,blockedWorldEpoch=-1,blockedBuildingVersion=-1;

export function rebuildBlockedBuildingTiles(){
    const version=state.buildingCollisionVersion||0;
    if(blockedEntityCount===state.entities.length&&blockedWorldSeed===state.worldSeed&&blockedWorldEpoch===state.worldEpoch&&blockedBuildingVersion===version)return;
    blockedBuildingTiles.clear();
    frontierBlockedBuildingTiles.clear();
    const blockedW=worldWidth();
    blockedTileWorldWidth=blockedW;
    blockedTileWorldHeight=worldHeight();
    for(const entity of state.entities){
        if(entity.dead||!entity.isBuilding())continue;
        const base=BUILDING_SIZE[entity.type]||{w:1,h:1};
        const scale=Math.max(0.25,Math.min(6,Number(entity.footprintScale)||1));
        const left=entity.x+0.5-(base.w*scale)/2;
        const right=entity.x+0.5+(base.w*scale)/2;
        const top=entity.y+0.5-(base.h*scale)/2;
        const bottom=entity.y+0.5+(base.h*scale)/2;
        for(let x=Math.floor(left);x<Math.ceil(right);x++){
            for(let y=Math.floor(top);y<Math.ceil(bottom);y++){
                if(x>=0&&y>=0&&x<blockedW&&y<blockedTileWorldHeight){
                    blockedBuildingTiles.add(y*blockedW+x);
                }else if(frontierEnabled()){
                    frontierBlockedBuildingTiles.add(x+","+y);
                }
            }
        }
    }
    blockedEntityCount=state.entities.length;
    blockedWorldSeed=state.worldSeed;
    blockedWorldEpoch=state.worldEpoch;
    blockedBuildingVersion=version;
}

export const JOB_MAP = [
    { building: TYPE.FARM,    job: "farmer" },
    { building: TYPE.LUMBER,  job: "woodcutter" },
    { building: TYPE.QUARRY,  job: "miner" },
    { building: TYPE.GOLDMINE, job: "goldminer" },
    { building: TYPE.TAVERN,  job: "innkeeper" },
    { building: TYPE.TEMPLE,  job: "acolyte" },
    // 1.2.23.1.183: a shrine is a real druid workplace, not decoration.
    { building: TYPE.SHRINE,  job: "druid" },
    { building: TYPE.MILL,    job: "miller" },
    { building: TYPE.STABLE,  job: "stablehand" },
    { building: TYPE.SAWMILL, job: "sawyer" },
    { building: TYPE.BAKERY,  job: "baker" },
    { building: TYPE.WELL,    job: "wellkeeper" },
    { building: TYPE.MASON,   job: "mason" },
    { building: TYPE.FORESTER, job: "forester" },
    { building: TYPE.WAREHOUSE, job: "hauler" },
    { building: TYPE.CLINIC,  job: "healer" },
    { building: TYPE.MARKET,   job: "merchant" },
    { building: TYPE.TOWN_HALL, job: "clerk" },
    { building: TYPE.SCHOOL,   job: "teacher" },
    { building: TYPE.BATHHOUSE, job: "bathkeeper" },
    { building: TYPE.GUILDHALL, job: "guildmaster" },
    { building: TYPE.WATCHHOUSE, job: "watchman" },
    { building: TYPE.BREWERY,  job: "brewer" },
    { building: TYPE.SMITHY,   job: "smith" },
    { building: TYPE.SCRIPTORIUM, job: "scribe" },
    { building: TYPE.FOREST_WORKS, job: "woodwright" },
    { building: TYPE.SHIPYARD, job: "shipwright" },
    { building: TYPE.PAPER_MILL, job: "papermaker" },
];

// ═══════════════════════════════════════════════════════════════
//  PER SIMULATION TICK
// ═══════════════════════════════════════════════════════════════

export function updateVillagers() {
    if (state.isPaused || state.gameOver) return;

    hazardTravelFactor=getHazardMovementFactor();
    rebuildBlockedBuildingTiles();
    const villagers=[];
    const workplaces=new Map(JOB_MAP.map(job=>[job,[]]));
    const workplacesByType=new Map(JOB_MAP.map(job=>[job.building,workplaces.get(job)]));
    for(const entity of state.entities){
        if(entity.dead)continue;
        if(entity.type===TYPE.VILLAGER)villagers.push(entity);
        const list=workplacesByType.get(entity.type);
        if(list)list.push(entity);
    }

    cleanupExpiredFuelBackfills(villagers);
    // Fuel is a settlement emergency, not a campaign-driver action. A low
    // reserve needs an absent fuel worker replaced before the hearths empty;
    // an illness that leaves a one-seat lumber camp or sawmill unstaffed is
    // equally urgent even while the current store is still healthy. Waiting
    // for both conditions to coincide made the order depend on a rare overlap
    // instead of on the real staffing gap.
    if (state.tick % FUEL_POLICY_INTERVAL === 0 && fuelEmergency()) {
        assignWorkerToVacantFuelJob();
    }
    const workerCounts=new Map();
    for(const villager of villagers){
        if(villager.workplace&&!villager.workplace.dead)workerCounts.set(villager.workplace,(workerCounts.get(villager.workplace)||0)+1);
    }

    villagers.forEach(v => {
        // Age is measured in settlement years, not in simulation ticks.
        // The year guard also prevents duplicate ageing if this system is
        // invoked more than once during the year-boundary tick.
        if (state.dayOfYear === 0 && v.lastAgedYear !== state.year) {
            v.age = Math.max(0, Number(v.age) || 0) + 1;
            v.lastAgedYear = state.year;
        }

        // Both the sick original and their temporary replacement keep their
        // job timers frozen for the duration of the one-shot order. No random
        // roll is consumed here, so the backfill cannot perturb the settlement's
        // later random sequence or rotate either worker.
        if (!(Number(v.fuelBackfillGuardUntil)>state.tick)
            && !(Number(v.fuelBackfillUntil)>state.tick)) {
            v.jobRefreshTimer--;
            if (v.jobRefreshTimer <= 0) {
                assignJob(v,workplaces,workerCounts);
                v.jobRefreshTimer = 80 + Math.floor(rand(0, 120));
            }
        }

        v.routineTimer--;
        if (v.routineTimer <= 0) advancePhase(v);
    });

    if (state.tick % 220 === 0 && state.resources.food > 4) {
        recordResourceMovement("food", -1, "residents-provisions", {
            from: { kind: "realm", id: "royal-stores" }, to: { kind: "population", id: "residents" },
            key: "food:residents:" + state.tick
        });
        addResource("food", -1);
    }
}

// A one-shot labour order. It is deliberately separate from the recurring job
// refresh: one healthy worker is moved into the empty fuel seat and no other
// building is re-sorted. Two transient fields are enough:
//   - fuelBackfillGuardUntil: one illness phase on the absent fuel worker
//   - fuelBackfillUntil:      the temporary replacement's lease
// The guard survives the replacement's death, so one phase cannot hire twice.
const FUEL_POLICY_INTERVAL = 20;
const FUEL_RESERVE = 18;
const FUEL_WORKPLACES = new Set([TYPE.LUMBER, TYPE.SAWMILL]);

function fuelEmergency(){
    return lowFuelReserve()||fuelStaffingGap();
}

// A completed fuel workplace with a sick worker and fewer healthy workers than
// its capacity is a real production gap. The reserve check alone missed this:
// a sawyer could fall ill while the store was healthy, stop production, and
// never receive the one-shot replacement intended for exactly that illness.
function fuelStaffingGap(){
    const crews=new Map();
    for(const entity of state.entities){
        if(entity.dead||entity.type!==TYPE.VILLAGER)continue;
        const building=entity.workplace;
        if(!building||building.dead||!FUEL_WORKPLACES.has(building.type))continue;
        if(building.construction&&building.construction.stage<3)continue;
        let crew=crews.get(building);
        if(!crew){crew={assigned:0,sick:0};crews.set(building,crew);}
        crew.assigned++;
        if(isSickVillager(entity))crew.sick++;
    }
    for(const [building,crew] of crews){
        const capacity=BUILDING_WORKFORCE[building.type]||0;
        if(capacity>0&&crew.sick>0&&crew.assigned-crew.sick<capacity)return true;
    }
    return false;
}

function lowFuelReserve(){
    // updateSettlementNeeds() publishes the live store total in the needs
    // summary. Reading the parent object made this policy silently inert in
    // the real game while a hand-shaped test object could still pass.
    const stock=Number(state.city?.needs?.summary?.firewoodStock);
    return Number.isFinite(stock)&&stock<=FUEL_RESERVE;
}
function isSickVillager(villager){
    return Number(villager.illnessUntilTick)>state.tick;
}
function fuelJobFor(building){
    const entry=JOB_MAP.find(row=>row.building===building.type);
    return entry?entry.job:"worker";
}
function canBackfill(villager){
    return !villager.dead&&villager.type===TYPE.VILLAGER&&!villager.isKing
        &&!isSickVillager(villager)&&!(Number(villager.fuelBackfillUntil)>state.tick);
}
function isCompletedWorkplace(villager){
    const building=villager.workplace;
    return building&&!building.dead&&!(building.construction&&building.construction.stage<3);
}
function fuelBackfillCandidate(){
    const villagers=state.entities.filter(entity=>entity.type===TYPE.VILLAGER&&canBackfill(entity));
    // Prefer a genuinely idle resident. Mature realms often have none.
    const idle=villagers.find(villager=>!villager.workplace);
    if(idle) return idle;
    // A builder whose site has already completed is still attached to the
    // finished building. Moving this worker does not take labour away from a
    // productive room and prevents the emergency order from reshuffling jobs.
    const strandedBuilder=villagers.find(villager=>String(villager.job||"").toLowerCase()==="builder"
        &&isCompletedWorkplace(villager)&&![TYPE.LUMBER,TYPE.SAWMILL].includes(villager.workplace.type));
    if(strandedBuilder) return strandedBuilder;
    // Last resort: take one healthy member of a crew that keeps another worker.
    const crewCounts=new Map();
    for(const villager of villagers){
        const building=villager.workplace;
        if(!building||building.dead) continue;
        crewCounts.set(building,(crewCounts.get(building)||0)+1);
    }
    return villagers.find(villager=>{
        const building=villager.workplace;
        if(!building||building.dead||[TYPE.LUMBER,TYPE.SAWMILL].includes(building.type)) return false;
        if(building.construction&&building.construction.stage<3) return false;
        const capacity=BUILDING_WORKFORCE[building.type]||0;
        return capacity>1&&(crewCounts.get(building)||0)>1;
    })||null;
}
export function assignWorkerToVacantFuelJob(){
    if (state.isPaused || state.gameOver) return null;
    for(const building of state.entities){
        if(building.dead||!building.isBuilding?.()
            ||![TYPE.LUMBER,TYPE.SAWMILL].includes(building.type)
            ||(building.construction&&building.construction.stage<3)) continue;
        const capacity=BUILDING_WORKFORCE[building.type]||0;
        if(capacity<=0) continue;
        const assigned=state.entities.filter(entity=>!entity.dead&&entity.type===TYPE.VILLAGER&&entity.workplace===building);
        const sick=assigned.filter(isSickVillager);
        if(!sick.length||assigned.length-sick.length>=capacity) continue;
        // The replacement lease and the illness guard both last for the whole
        // phase. Either one blocks a second order, including after the first
        // replacement dies.
        if(assigned.some(villager=>Number(villager.fuelBackfillUntil)>state.tick)) continue;
        if(sick.some(villager=>Number(villager.fuelBackfillGuardUntil)>state.tick)) continue;
        const replacement=fuelBackfillCandidate();
        if(!replacement) continue;
        const guardUntil=Math.max(state.tick+1,...sick.map(villager=>Number(villager.illnessUntilTick)||0));
        for(const villager of sick) villager.fuelBackfillGuardUntil=guardUntil;
        replacement.workplace=building;
        replacement.job=fuelJobFor(building);
        replacement.anchor={x:building.x,y:building.y};
        replacement.routinePhase=4;
        replacement.routineTimer=1;
        replacement.velocityX=0;
        replacement.velocityY=0;
        replacement.fuelBackfillUntil=guardUntil;
        replacement.jobRefreshTimer=80;
        return { ok:true, villagerId:replacement.id, buildingId:building.id, job:replacement.job };
    }
    return null;
}

function cleanupExpiredFuelBackfills(villagers){
    for(const villager of villagers){
        if(villager.type!==TYPE.VILLAGER) continue;
        if(Number(villager.fuelBackfillGuardUntil)<=state.tick){
            if(isSickVillager(villager)) villager.fuelBackfillGuardUntil=Number(villager.illnessUntilTick)||0;
            else delete villager.fuelBackfillGuardUntil;
        }
        if(villager.fuelBackfillUntil===undefined||Number(villager.fuelBackfillUntil)>state.tick) continue;
        const building=villager.workplace&&!villager.workplace.dead?villager.workplace:null;
        const sickAtBuilding=building?state.entities.filter(other=>!other.dead&&other.type===TYPE.VILLAGER
            &&other.workplace===building&&isSickVillager(other)):[];
        if(sickAtBuilding.length){
            villager.fuelBackfillUntil=Math.max(state.tick+1,...sickAtBuilding.map(other=>Number(other.illnessUntilTick)||0));
            continue;
        }
        const capacity=building?(BUILDING_WORKFORCE[building.type]||0):0;
        const healthy=building?state.entities.filter(other=>!other.dead&&other.type===TYPE.VILLAGER
            &&other.workplace===building&&!isSickVillager(other)).length:0;
        if(building&&healthy<capacity){
            // The recovered original cannot fill the whole seat (for example a
            // second worker died); keep the productive replacement and hand it
            // back to the normal assignment cycle.
            delete villager.fuelBackfillUntil;
            continue;
        }
        // The original worker is back or the building is gone. Release the
        // temporary seat; this is the only reset and it happens after the
        // illness, never as part of the one-shot assignment.
        villager.workplace=null;
        villager.job="wanderer";
        villager.anchor={...(villager.home||{x:villager.x,y:villager.y})};
        villager.routinePhase=4;
        villager.routineTimer=1;
        villager.jobRefreshTimer=0;
        delete villager.fuelBackfillUntil;
    }
}

// ═══════════════════════════════════════════════════════════════
//  PER FRAME — Smooth Movement
// ═══════════════════════════════════════════════════════════════

// At most one A* search per movement call. Without this gate several blocked
// residents could each start a search in the same frame and stack into a long
// task; a resident that does not get the token simply tries again next call.
let pathSearchesLeft=1;
// Reused every movement call. Residents move continuously, but the container
// objects do not have to be reallocated twice per frame and then collected.
const movementUnits=[];
const movementEnemies=[];
const enemyBuckets=new Map();
const residentBuckets=new Map();
const bucketPool=[];
const movementAvoid={x:0,y:0};
const BUCKET_STRIDE=4096;
// Reuse the same version string across every resident and movement substep.
// Rebuilding it per unit was two short strings per moving resident per call.
let movementPathVersion="";
let movementPathCollision=-1;
let movementPathRoads=-1;
function refreshMovementPathVersion(){
    const collision=state.buildingCollisionVersion||0;
    const roads=state.roads?.revision||0;
    if(collision!==movementPathCollision||roads!==movementPathRoads){
        movementPathCollision=collision;
        movementPathRoads=roads;
        movementPathVersion=collision+":"+roads;
    }
    return movementPathVersion;
}
// Warm the path search while the start overlay is still covering the realm.
// A* and its route cache are pure reads of the generated world; warming the
// common resident routes removes the first cold searches from gameplay.
export function warmVillagerPaths(maxSearches = 18) {
    const villagers = [], targets = [];
    for (const entity of state.entities) {
        if (entity.dead) continue;
        if (entity.type === TYPE.VILLAGER) villagers.push(entity);
        else if (entity.isBuilding()) targets.push(entity);
    }
    const limit = Math.min(maxSearches, villagers.length * Math.max(1, targets.length));
    let searches = 0;
    for (const villager of villagers) {
        if (searches >= limit) break;
        const destination = villager.workplace || villager.home || targets[searches % Math.max(1, targets.length)];
        if (!destination) continue;
        const targetX = destination.x ?? villager.targetX;
        const targetY = destination.y ?? villager.targetY;
        if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) continue;
        findPath(villager.x, villager.y, targetX, targetY);
        searches++;
    }
    return searches;
}

export function updateFriendlyMovement(deltaSeconds) {
    if (state.isPaused || state.gameOver) return;
    if (deltaSeconds <= 0 || deltaSeconds > 0.2) return;
    pathSearchesLeft=1;
    refreshMovementPathVersion();
    rebuildBlockedBuildingTiles();
    const units=movementUnits,enemies=movementEnemies;
    units.length=0;enemies.length=0;
    let keep=null;
    for(const entity of state.entities){
        if(entity.dead)continue;
        if(MOVING_TYPES.has(entity.type))units.push(entity);
        if(entity.isEnemy())enemies.push(entity);
        if(entity.type===TYPE.KEEP)keep=entity;
    }
    const buckets = enemies.length ? enemyBuckets : null;
    const bucketSize = FLEE_DISTANCE;
    if (buckets) {
        for (const local of buckets.values()) bucketPool.push(local);
        buckets.clear();
        for (const enemy of enemies) {
            const key = Math.floor(enemy.x / bucketSize) * BUCKET_STRIDE + Math.floor(enemy.y / bucketSize);
            let local = buckets.get(key);
            if (!local) {
                local = bucketPool.pop() || [];
                local.length = 0;
                buckets.set(key, local);
            }
            local.push(enemy);
        }
    }

    // Residents need personal space even when their route targets coincide.
    // A tiny spatial hash keeps this local instead of comparing every pair.
    const unitBuckets = residentBuckets;
    for (const local of unitBuckets.values()) bucketPool.push(local);
    unitBuckets.clear();
    const unitBucketSize = 1.7;
    for (const unit of units) {
        const key = Math.floor(unit.x / unitBucketSize) * BUCKET_STRIDE + Math.floor(unit.y / unitBucketSize);
        let local = unitBuckets.get(key);
        if (!local) {
            local = bucketPool.pop() || [];
            local.length = 0;
            unitBuckets.set(key, local);
        }
        local.push(unit);
    }

    units.forEach(unit => {
        if (frontierResidentAsleep(unit)) return;
        const threat = buckets ? findThreat(unit, buckets, bucketSize) : null;
        if (threat) {
            handleFlee(unit, threat, deltaSeconds, keep);
            return;
        }
        // Residents at work or asleep do not move, so their unused separation
        // vector is pointless work. Skip the neighbourhood scan for them.
        const stationary = unit.routinePhase === ROUTINE.WORKING || unit.routinePhase === ROUTINE.RESTING;
        const avoid = stationary ? movementAvoid : separationSteer(unit, unitBuckets, unitBucketSize, movementAvoid);
        if (stationary) { avoid.x = 0; avoid.y = 0; }
        handleRoutineMovement(unit, deltaSeconds, avoid);
    });
}

// ═══════════════════════════════════════════════════════════════
//  FLIGHT
// ═══════════════════════════════════════════════════════════════

function findThreat(unit, buckets, bucketSize) {
    if (unit.type === TYPE.GUARD || unit.type === TYPE.KNIGHT) return null;
    let closest = null;
    let closestDist = FLEE_DISTANCE;
    const minX = Math.floor((unit.x - FLEE_DISTANCE) / bucketSize);
    const maxX = Math.floor((unit.x + FLEE_DISTANCE) / bucketSize);
    const minY = Math.floor((unit.y - FLEE_DISTANCE) / bucketSize);
    const maxY = Math.floor((unit.y + FLEE_DISTANCE) / bucketSize);
    for (let bx = minX; bx <= maxX; bx++) {
        for (let by = minY; by <= maxY; by++) {
            const local = buckets.get(bx * BUCKET_STRIDE + by);
            if (!local) continue;
            for (const enemy of local) {
                const d = Math.hypot(unit.x - enemy.x, unit.y - enemy.y);
                if (d < closestDist) { closestDist = d; closest = enemy; }
            }
        }
    }
    return closest;
}

// Materialised frontier residents are real, persistent units, but only the
// ones near the camera need live walking, pathfinding and terrain sampling.
// Remote frontier chunks stay frozen here while their records, jobs and
// construction sites keep simulating; otherwise a long exploration pan leaves
// dozens of distant residents sampling terrain every frame and spends the
// whole low-end frame budget.
function frontierResidentAsleep(unit) {
    if (unit?.materializedRole !== "resident" || !unit.materializedChunk) return false;
    const camera = state.camera, canvas = state.canvas;
    const zoom = Number(state.zoom);
    if (!camera || !canvas || !(zoom > 0) || !(Number(canvas.width) > 0) || !(Number(canvas.height) > 0)) return false;
    const tile = 48 * zoom;
    const margin = 8;
    const minX = Number(camera.x) / tile - margin;
    const minY = Number(camera.y) / tile - margin;
    const maxX = (Number(camera.x) + Number(canvas.width)) / tile + margin;
    const maxY = (Number(camera.y) + Number(canvas.height)) / tile + margin;
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) return false;
    return unit.x < minX || unit.x > maxX || unit.y < minY || unit.y > maxY;
}

function handleFlee(unit, threat, dt, keep=null) {
    unit.visualState = "flee";
    const anchor = unit.anchor || unit.home || { x: unit.x, y: unit.y };
    const target = keep || anchor;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 2) {
        const speed = (UNIT_SPEED[unit.type] || 1.0) * FLEE_SPEED_MULT * hazardTravelFactor;
        const s = Math.min(1, dt * 5);
        unit.velocityX += ((dx / dist) * speed - unit.velocityX) * s;
        unit.velocityY += ((dy / dist) * speed - unit.velocityY) * s;
        const nx = unit.x + unit.velocityX * dt;
        const ny = unit.y + unit.velocityY * dt;
        if (isWalkable(nx, ny)) {
            unit.x = nx; unit.y = ny;
            unit.state = "walk";
            if (Math.abs(unit.velocityX) > 0.02) unit.facing = unit.velocityX > 0 ? 1 : -1;
        }
    }
}

// ═══════════════════════════════════════════════════════════════
//  ROUTINES
// ═══════════════════════════════════════════════════════════════

function advancePhase(unit) {
    unit.routinePhase = (unit.routinePhase + 1) % 5;
    unit.leisureType = null;
    switch (unit.routinePhase) {
        case ROUTINE.GO_TO_WORK:
            unit.routineActivity = "commute";
            if (unit.workplace && !unit.workplace.dead) setTargetNear(unit, unit.workplace.x, unit.workplace.y, 1.5);
            unit.routineTimer = 80 + Math.floor(rand(0, 60));
            break;
        case ROUTINE.WORKING:
            unit.routineActivity = "work";
            unit.targetX = unit.x; unit.targetY = unit.y;
            unit.velocityX = 0; unit.velocityY = 0;
            unit.visualState = "work";
            unit.routineTimer = ROUTINE.WORK_DURATION + Math.floor(rand(0, 80));
            break;
        case ROUTINE.ON_BREAK: {
            const safety = Number(unit.person?.needs?.safety ?? 50);
            const leisure = safety < 35 ? null : nearestLeisureSpot(unit);
            if (leisure) {
                unit.routineActivity = "social";
                unit.leisureType = leisure.type;
                setTargetNear(unit, leisure.x, leisure.y, 2.5);
            } else {
                unit.routineActivity = "leisure";
                const radius = safety < 35 ? 2 : (WANDER_RADIUS[unit.type] || 15);
                setTargetNear(unit, unit.anchor.x, unit.anchor.y, radius);
            }
            unit.visualState = "idle";
            unit.routineTimer = ROUTINE.BREAK_DURATION + Math.floor(rand(0, 40));
            break;
        }
        case ROUTINE.GO_HOME:
            unit.routineActivity = "homeward";
            setTargetNear(unit, unit.home.x, unit.home.y, 2);
            unit.routineTimer = 60 + Math.floor(rand(0, 40));
            break;
        case ROUTINE.RESTING:
            unit.routineActivity = "rest";
            unit.targetX = unit.x; unit.targetY = unit.y;
            unit.velocityX = 0; unit.velocityY = 0;
            unit.visualState = "idle";
            const restNeed = Number(unit.person?.needs?.rest ?? 50);
            const recoveryTime = Math.max(0, 50 - restNeed);
            unit.routineTimer = ROUTINE.REST_DURATION + Math.floor(rand(0, 60)) + Math.floor(recoveryTime * 0.8);
            break;
    }
}

function handleRoutineMovement(unit, dt, avoid = { x: 0, y: 0 }) {
    if (unit.routinePhase === ROUTINE.WORKING || unit.routinePhase === ROUTINE.RESTING) {
        unit.velocityX *= 0.9;
        unit.velocityY *= 0.9;
        return;
    }
    moveToward(unit, dt, avoid);
}

// ═══════════════════════════════════════════════════════════════
//  MOVEMENT ENGINE
// ═══════════════════════════════════════════════════════════════

function moveToward(unit, dt, avoid = { x: 0, y: 0 }) {
    if (unit.movePause > 0) {
        unit.movePause -= dt;
        unit.velocityX += (0 - unit.velocityX) * Math.min(1, dt * 6);
        unit.velocityY += (0 - unit.velocityY) * Math.min(1, dt * 6);
        unit.visualState = "idle";
        return;
    }

    const targetTileX=Math.floor(unit.targetX),targetTileY=Math.floor(unit.targetY);
    if(unit.path&&(unit.pathTargetX!==targetTileX||unit.pathTargetY!==targetTileY||unit.pathVersion!==movementPathVersion))unit.path=null;
    const travelSpeed = (UNIT_SPEED[unit.type] || 1)*getRoadSpeedMultiplier(unit.x,unit.y)*getForestMovementFactorAt(unit.x,unit.y)*hazardTravelFactor
        / waterTravelCostAt(unit.x,unit.y);
    if(unit.path&&followCachedPath(unit,dt,travelSpeed,avoid))return;

    const dx = unit.targetX - unit.x;
    const dy = unit.targetY - unit.y;
    const dist = Math.hypot(dx, dy);

    if (dist < 0.2 || !isWalkable(unit.targetX, unit.targetY)) {
        unit.path=null;unit.velocityX = 0; unit.velocityY = 0;
        unit.visualState = "idle";
        unit.movePause = rand(0.5, 2.0);
        setTargetNear(unit, unit.anchor.x, unit.anchor.y, WANDER_RADIUS[unit.type] || 12);
        return;
    }

    // Steer around neighbours, but keep the target vector dominant so a crowd
    // cannot trap a resident in a permanent orbit around a doorway.
    const steerX = dx / dist + (avoid.x || 0) * 1.15;
    const steerY = dy / dist + (avoid.y || 0) * 1.15;
    const steerLength = Math.hypot(steerX, steerY) || 1;
    const s = Math.min(1, dt * 4);
    unit.velocityX += ((steerX / steerLength) * travelSpeed - unit.velocityX) * s;
    unit.velocityY += ((steerY / steerLength) * travelSpeed - unit.velocityY) * s;

    const nx = unit.x + unit.velocityX * dt;
    const ny = unit.y + unit.velocityY * dt;

    let moved = false;
    if (isWalkable(nx, ny, unit)) {
        unit.x = nx; unit.y = ny; moved = true;
    } else if (isWalkable(nx, unit.y, unit)) {
        unit.x = nx; moved = true;
    } else if (isWalkable(unit.x, ny, unit)) {
        unit.y = ny; moved = true;
    }
    // Cheap axis sliding handles most small obstacles. Invoke A* only when
    // both axis alternatives are blocked, avoiding path searches on ordinary frames.
    if(!moved){
        if(pathSearchesLeft<=0)return;
        pathSearchesLeft--;
        // Residents steer locally; 600 expanded nodes is ample for a home or
        // workplace trip. Campaign and carrier routes keep the full default.
        const route=findPath(unit.x,unit.y,unit.targetX,unit.targetY,600);
        if(route?.length){
            unit.path=route;unit.pathIndex=0;unit.pathTargetX=targetTileX;unit.pathTargetY=targetTileY;
            unit.pathVersion=movementPathVersion;
            if(followCachedPath(unit,dt,travelSpeed,avoid))return;
        }
    }
    if (moved) {
        unit.state = "walk";
        unit.visualState = "walk";
        if (Math.abs(unit.velocityX) > 0.02) unit.facing = unit.velocityX > 0 ? 1 : -1;
    } else {
        unit.path=null;unit.velocityX = 0; unit.velocityY = 0;
        unit.movePause = rand(0.3, 1.0);
        unit.visualState = "idle";
        const anchor = unit.anchor || unit.home || {x:unit.x,y:unit.y};
        setTargetNear(unit, anchor.x, anchor.y, WANDER_RADIUS[unit.type] || 12);
    }
}

// ═══════════════════════════════════════════════════════════════
//  HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════

function setTargetNear(unit, cx, cy, radius) {
    for (let i = 0; i < 20; i++) {
        const a = rand(0, Math.PI * 2);
        const r = Math.sqrt(rand(0, 1)) * radius;
        const tx = cx + Math.cos(a) * r;
        const ty = cy + Math.sin(a) * r;
        if (isWalkable(tx, ty)) {
            unit.targetX = tx; unit.targetY = ty;
            return;
        }
    }
    unit.targetX = unit.x; unit.targetY = unit.y;
    unit.movePause = rand(1, 3);
}

export function isWalkable(x, y) {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (frontierEnabled()) {
        if (tx < -FRONTIER_LIMIT || ty < -FRONTIER_LIMIT || tx > FRONTIER_LIMIT || ty > FRONTIER_LIMIT) return false;
    } else if (tx < 0 || ty < 0 || tx >= worldWidth() || ty >= worldHeight()) return false;
    if (isWaterAt(x, y)) {
        // A built river or lake bridge is walkable even though the tile is
        // under water; open water stays closed.
        const bridge = state.roads?.tiles?.[tileId(tx, ty)];
        if (!(bridge && bridge.structure === "bridge")) return false;
    }
    if (isHazardTileBlocked(tx, ty)) return false;
    if (frontierBlockedBuildingTiles.has(tx + "," + ty)) return false;
    if (tx >= 0 && ty >= 0 && tx < blockedTileWorldWidth && ty < blockedTileWorldHeight) {
        return !blockedBuildingTiles.has(ty * blockedTileWorldWidth + tx);
    }
    return true;
}

// Adapter for the global chunk router. Water tiles are only enterable when a
// persisted bridge road exists there; the router itself still plans crossings
// for the road builder through its terrain-only mode.
function isChunkRouteWalkable(tx, ty, info = {}) {
    if (info && info.water) {
        if (!info.bridge) return false;
        const bridge = state.roads?.tiles?.[tileId(tx, ty)];
        if (!(bridge && bridge.structure === "bridge")) return false;
        if (isHazardTileBlocked(tx, ty)) return false;
        return !frontierBlockedBuildingTiles.has(tx + "," + ty);
    }
    return isWalkable(tx + 0.5, ty + 0.5);
}

// Direct A* used to allocate a Map/Set plus one object per visited node for
// every search. On the low-end profile a single path took 5-16 ms and several
// could collide in one movement call. The search is unchanged, but its state
// now lives in reusable typed arrays with generation stamps, so a node costs
// an array slot instead of an object and a hash entry.
const ASTAR_DX = Object.freeze([-1, 1, 0, 0, -1, 1, -1, 1]);
const ASTAR_DY = Object.freeze([0, 0, -1, 1, -1, -1, 1, 1]);
const ASTAR_STEP = Object.freeze([1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2]);
let astarBufferSize = 0;
let astarCost = new Float64Array(0);
let astarParent = new Int32Array(0);
let astarSeen = new Uint32Array(0);
let astarClosed = new Uint32Array(0);
let astarGeneration = 0;
let astarHeapIndex = new Int32Array(0);
let astarHeapG = new Float64Array(0);
let astarHeapF = new Float64Array(0);
let astarHeapLength = 0;
let astarPoppedG = 0;

function ensureAstarBuffers(size, initialHeap) {
    if (size > astarBufferSize) {
        astarBufferSize = size;
        astarCost = new Float64Array(size);
        astarParent = new Int32Array(size);
        astarSeen = new Uint32Array(size);
        astarClosed = new Uint32Array(size);
        astarGeneration = 0;
    }
    if (initialHeap > astarHeapIndex.length) {
        const capacity = Math.max(64, initialHeap);
        astarHeapIndex = new Int32Array(capacity);
        astarHeapG = new Float64Array(capacity);
        astarHeapF = new Float64Array(capacity);
    }
    astarGeneration++;
    if (astarGeneration === 0) {
        astarSeen.fill(0);
        astarClosed.fill(0);
        astarGeneration = 1;
    }
    astarHeapLength = 0;
}

function growAstarHeap() {
    const capacity = astarHeapIndex.length * 2;
    const index = new Int32Array(capacity);
    const g = new Float64Array(capacity);
    const f = new Float64Array(capacity);
    index.set(astarHeapIndex);
    g.set(astarHeapG);
    f.set(astarHeapF);
    astarHeapIndex = index;
    astarHeapG = g;
    astarHeapF = f;
}

function astarHeapPush(index, g, f) {
    if (astarHeapLength >= astarHeapIndex.length) growAstarHeap();
    let slot = astarHeapLength++;
    while (slot > 0) {
        const parent = (slot - 1) >> 1;
        if (astarHeapF[parent] <= f) break;
        astarHeapIndex[slot] = astarHeapIndex[parent];
        astarHeapG[slot] = astarHeapG[parent];
        astarHeapF[slot] = astarHeapF[parent];
        slot = parent;
    }
    astarHeapIndex[slot] = index;
    astarHeapG[slot] = g;
    astarHeapF[slot] = f;
}

function astarHeapPop() {
    const first = astarHeapIndex[0];
    astarPoppedG = astarHeapG[0];
    astarHeapLength--;
    if (astarHeapLength > 0) {
        const lastIndex = astarHeapIndex[astarHeapLength];
        const lastG = astarHeapG[astarHeapLength];
        const lastF = astarHeapF[astarHeapLength];
        let slot = 0;
        while (true) {
            const left = slot * 2 + 1, right = left + 1;
            if (left >= astarHeapLength) break;
            const child = right < astarHeapLength && astarHeapF[right] < astarHeapF[left] ? right : left;
            if (astarHeapF[child] >= lastF) break;
            astarHeapIndex[slot] = astarHeapIndex[child];
            astarHeapG[slot] = astarHeapG[child];
            astarHeapF[slot] = astarHeapF[child];
            slot = child;
        }
        astarHeapIndex[slot] = lastIndex;
        astarHeapG[slot] = lastG;
        astarHeapF[slot] = lastF;
    }
    return first;
}

const pathHeuristic=(x,y,tx,ty)=>{
    const dx=Math.abs(tx-x),dy=Math.abs(ty-y);
    return Math.max(dx,dy)+(Math.SQRT2-1)*Math.min(dx,dy);
};

// A bounded A* search is only invoked when direct steering meets an obstacle.
// Routes are cached on each unit and invalidated when its destination or the
// building-collision version changes.
let lastDirectPathResult = "none";
// Outside the founded rectangle there is no dense world grid to index. This
// local BFS builds only the window that contains both ends, so villagers can
// take a nearby frontier job without allocating a buffer for the endless map.
function findLocalPathDirect(startX,startY,targetX,targetY){
    const sx=Math.floor(startX),sy=Math.floor(startY),tx=Math.floor(targetX),ty=Math.floor(targetY);
    if(frontierEnabled()&&(Math.abs(tx)>FRONTIER_LIMIT||Math.abs(ty)>FRONTIER_LIMIT)){lastDirectPathResult="invalid";return null;}
    if(!isWalkable(tx+0.5,ty+0.5)){lastDirectPathResult="unreachable";return null;}
    if(sx===tx&&sy===ty){lastDirectPathResult="found";return [];}
    const margin=8;
    const minX=Math.min(sx,tx)-margin,maxX=Math.max(sx,tx)+margin;
    const minY=Math.min(sy,ty)-margin,maxY=Math.max(sy,ty)+margin;
    const W=maxX-minX+1,H=maxY-minY+1;
    if(W<=0||H<=0||W*H>14400){lastDirectPathResult="cap";return null;}
    const size=W*H;
    const visited=new Uint8Array(size);
    const parent=new Int32Array(size).fill(-1);
    const queue=new Int32Array(size);
    const local=(x,y)=>(y-minY)*W+(x-minX);
    const start=local(sx,sy),target=local(tx,ty);
    let head=0,tail=0,visitedCount=0;
    visited[start]=1;queue[tail++]=start;
    while(head<tail&&visitedCount<6000){
        const current=queue[head++];visitedCount++;
        if(current===target){
            const route=[];let cursor=target;
            while(cursor!==start){
                route.push({x:(cursor%W)+minX+0.5,y:Math.floor(cursor/W)+minY+0.5});
                cursor=parent[cursor];
                if(cursor===-1){lastDirectPathResult="unreachable";return null;}
            }
            lastDirectPathResult="found";route.reverse();return route;
        }
        const cx=current%W+minX,cy=Math.floor(current/W)+minY;
        for(let direction=0;direction<8;direction++){
            const dx=ASTAR_DX[direction],dy=ASTAR_DY[direction];
            const nx=cx+dx,ny=cy+dy;
            if(nx<minX||ny<minY||nx>maxX||ny>maxY)continue;
            const next=local(nx,ny);
            if(visited[next])continue;
            if(!isWalkable(nx+0.5,ny+0.5)){visited[next]=1;continue;}
            if(dx!==0&&dy!==0&&(!isWalkable(cx+dx+0.5,cy+0.5)||!isWalkable(cx+0.5,cy+dy+0.5)))continue;
            visited[next]=1;parent[next]=current;queue[tail++]=next;
        }
    }
    lastDirectPathResult=visitedCount>=6000?"cap":"unreachable";
    return null;
}

function findPathDirect(startX,startY,targetX,targetY,maxNodes=1800){
    rebuildBlockedBuildingTiles();
    lastDirectPathResult = "none";
    const W=worldWidth(),H=worldHeight();
    const sx=Math.floor(startX),sy=Math.floor(startY),tx=Math.floor(targetX),ty=Math.floor(targetY);
    if(frontierEnabled()&&(sx<0||sy<0||tx<0||ty<0||sx>=W||sy>=H||tx>=W||ty>=H)){
        return findLocalPathDirect(startX,startY,targetX,targetY);
    }
    if(sx<0||sy<0||tx<0||ty<0||sx>=W||sy>=H||tx>=W||ty>=H){lastDirectPathResult="invalid";return null;}
    if(sx===tx&&sy===ty){lastDirectPathResult="found";return [];}
    if(!isWalkable(tx+0.5,ty+0.5)){lastDirectPathResult="unreachable";return null;}
    const start=sy*W+sx,target=ty*W+tx;
    const limit=Math.max(100,Math.min(5000,Math.floor(maxNodes)||1800));
    ensureAstarBuffers(W*H,Math.max(64,limit*8+16));
    const generation=astarGeneration;
    astarSeen[start]=generation;
    astarCost[start]=0;
    astarParent[start]=-1;
    astarHeapPush(start,0,pathHeuristic(sx,sy,tx,ty)*0.78);
    let visited=0;
    while(astarHeapLength&&visited<limit){
        const current=astarHeapPop();
        const currentG=astarPoppedG;
        if(astarClosed[current]===generation)continue;
        if(currentG!==astarCost[current])continue;
        if(current===target){
            const route=[];let cursor=target;
            while(cursor!==start){
                route.push({x:(cursor%W)+0.5,y:Math.floor(cursor/W)+0.5});
                cursor=astarParent[cursor];
                if(cursor===-1){lastDirectPathResult="unreachable";return null;}
            }
            lastDirectPathResult="found";
            route.reverse();return route;
        }
        astarClosed[current]=generation;visited++;
        const currentX=current%W,currentY=Math.floor(current/W);
        for(let direction=0;direction<8;direction++){
            const dx=ASTAR_DX[direction],dy=ASTAR_DY[direction];
            const nx=currentX+dx,ny=currentY+dy;
            if(nx<0||ny<0||nx>=W||ny>=H)continue;
            const next=ny*W+nx;
            if(astarClosed[next]===generation)continue;
            if(astarSeen[next]!==generation&&!isWalkable(nx+0.5,ny+0.5)){
                // A tile that cannot be entered is closed for this search. It
                // cannot become walkable while the search runs, so every other
                // neighbour need not repeat the water/hazard/building checks.
                astarClosed[next]=generation;continue;
            }
            if(dx!==0&&dy!==0&&(!isWalkable(currentX+dx+0.5,currentY+0.5)||!isWalkable(currentX+0.5,currentY+dy+0.5)))continue;
            const nextCost=currentG+ASTAR_STEP[direction]*getRoadTravelCost(nx+0.5,ny+0.5)*waterTravelCostAt(nx+0.5,ny+0.5);
            const known=astarSeen[next]===generation?astarCost[next]:Infinity;
            if(nextCost>=known)continue;
            astarSeen[next]=generation;astarCost[next]=nextCost;astarParent[next]=current;
            astarHeapPush(next,nextCost,nextCost+pathHeuristic(nx,ny,tx,ty)*0.78);
        }
    }
    lastDirectPathResult = astarHeapLength ? "cap" : "unreachable";
    return null;
}

// ═══════════════════════════════════════════════════════════════
//  HIERARCHICAL FALLBACK — coarse route, local A* segments
//  Local unit paths keep the 5,000-node search guard. A failed long
//  direct search is refined through a coarse walkability grid, never by
//  increasing the per-call node budget.
// ═══════════════════════════════════════════════════════════════

const HIERARCHICAL_TRIGGER_DISTANCE = 64;
const HIERARCHICAL_LOCAL_CAP = 5000;
const HIERARCHICAL_GRID_CACHE_LIMIT = 24;
const hierarchicalGridCache = new Map();
const pathCacheStats = { hits: 0, misses: 0, evictions: 0, invalidations: 0, routeHits: 0, routeMisses: 0, chunkDirect: 0 };
const PATH_RESULT_CACHE_LIMIT = 512;
const pathResultCache = new Map();
let pathResultWorldKey = null;
let reachableTileCache = null;
let cacheWorldKey = null;

function walkabilityKey() {
    return [state.worldEpoch || 0, worldWidth(), worldHeight(), state.buildingCollisionVersion || 0].join(":");
}

// A world key describes the walkability and dimensions that a cached grid
// belongs to. If it changes, every old grid is unusable and is dropped now
// instead of waiting for LRU eviction. Terrain painters must bump worldEpoch;
// building placement already bumps buildingCollisionVersion.
function invalidateWorldCache(nextKey) {
    if (cacheWorldKey === null) {
        cacheWorldKey = nextKey;
        return;
    }
    if (cacheWorldKey === nextKey) return;
    hierarchicalGridCache.clear();
    reachableTileCache = null;
    cacheWorldKey = nextKey;
    pathCacheStats.invalidations++;
}

// Read-only diagnostics for tests and the developer overlay. estimatedBytes
// counts the retained grid representatives plus each unique reachability
// buffer; it is a lower bound, not a heap measurement.
export function getPathCacheStats() {
    const uniqueReachable = new Set();
    let estimatedBytes = 0;
    for (const grid of hierarchicalGridCache.values()) {
        estimatedBytes += grid.reps.byteLength;
        if (!uniqueReachable.has(grid.reachable)) {
            uniqueReachable.add(grid.reachable);
            estimatedBytes += grid.reachable.tiles.byteLength;
        }
    }
    return {
        size: hierarchicalGridCache.size,
        limit: HIERARCHICAL_GRID_CACHE_LIMIT,
        estimatedBytes,
        worldKey: cacheWorldKey,
        ...pathCacheStats
    };
}

export function clearPathCache() {
    hierarchicalGridCache.clear();
    pathResultCache.clear();
    pathResultWorldKey = null;
    reachableTileCache = null;
    cacheWorldKey = null;
    pathCacheStats.hits = 0;
    pathCacheStats.misses = 0;
    pathCacheStats.evictions = 0;
    pathCacheStats.invalidations = 0;
    pathCacheStats.routeHits = 0;
    pathCacheStats.routeMisses = 0;
    pathCacheStats.chunkDirect = 0;
}

function getReachableTiles(startX, startY) {
    const W = worldWidth(), H = worldHeight();
    const currentKey = walkabilityKey();
    invalidateWorldCache(currentKey);
    const startTile = Math.floor(startY) * W + Math.floor(startX);
    const key = `${currentKey}:${startTile}`;
    if (reachableTileCache && reachableTileCache.key === key) return reachableTileCache;
    if (!isWalkable(startX, startY)) return null;

    const tiles = new Uint8Array(W * H);
    const queue = new Int32Array(W * H);
    let head = 0, tail = 0;
    tiles[startTile] = 1;
    queue[tail++] = startTile;
    while (head < tail) {
        const current = queue[head++];
        const x = current % W, y = Math.floor(current / W);
        if (x > 0) {
            const next = current - 1;
            if (!tiles[next] && isWalkable(x - 0.5, y + 0.5)) { tiles[next] = 1; queue[tail++] = next; }
        }
        if (x + 1 < W) {
            const next = current + 1;
            if (!tiles[next] && isWalkable(x + 1.5, y + 0.5)) { tiles[next] = 1; queue[tail++] = next; }
        }
        if (y > 0) {
            const next = current - W;
            if (!tiles[next] && isWalkable(x + 0.5, y - 0.5)) { tiles[next] = 1; queue[tail++] = next; }
        }
        if (y + 1 < H) {
            const next = current + W;
            if (!tiles[next] && isWalkable(x + 0.5, y + 1.5)) { tiles[next] = 1; queue[tail++] = next; }
        }
    }
    reachableTileCache = { key, tiles, W, H };
    return reachableTileCache;
}

function getHierarchicalGrid(cellSize, reachable) {
    const W = reachable.W, H = reachable.H;
    const key = `${reachable.key}:${cellSize}`;
    const cached = hierarchicalGridCache.get(key);
    if (cached) {
        // Map preserves insertion order. Re-inserting a hit makes the oldest
        // entry the least recently used candidate for the next eviction.
        pathCacheStats.hits++;
        hierarchicalGridCache.delete(key);
        hierarchicalGridCache.set(key, cached);
        return cached;
    }
    pathCacheStats.misses++;

    const cols = Math.ceil(W / cellSize), rows = Math.ceil(H / cellSize);
    const reps = new Int32Array(cols * rows).fill(-1);
    for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
            const left = cx * cellSize, top = cy * cellSize;
            const centerX = left + cellSize / 2, centerY = top + cellSize / 2;
            let best = -1, bestDistance = Infinity;
            for (let y = top; y < Math.min(H, top + cellSize); y++) {
                for (let x = left; x < Math.min(W, left + cellSize); x++) {
                    const tile = y * W + x;
                    if (!reachable.tiles[tile]) continue;
                    const d = (x + 0.5 - centerX) ** 2 + (y + 0.5 - centerY) ** 2;
                    if (d < bestDistance) { bestDistance = d; best = tile; }
                }
            }
            reps[cy * cols + cx] = best;
        }
    }
    const grid = { cellSize, cols, rows, reps, W, H, key, reachable };
    hierarchicalGridCache.set(key, grid);
    while (hierarchicalGridCache.size > HIERARCHICAL_GRID_CACHE_LIMIT) {
        const oldestKey = hierarchicalGridCache.keys().next().value;
        hierarchicalGridCache.delete(oldestKey);
        pathCacheStats.evictions++;
    }
    return grid;
}

function hierarchicalRoute(grid, startX, startY, targetX, targetY) {
    const { cols, rows, reps, W } = grid;
    const startTile = Math.floor(startY) * W + Math.floor(startX);
    const targetTile = Math.floor(targetY) * W + Math.floor(targetX);
    if (!grid.reachable.tiles[startTile] || !grid.reachable.tiles[targetTile]) return null;
    const cellIndex = (x, y) => {
        const cx = Math.max(0, Math.min(cols - 1, Math.floor(x / grid.cellSize)));
        const cy = Math.max(0, Math.min(rows - 1, Math.floor(y / grid.cellSize)));
        return cy * cols + cx;
    };
    const startCell = cellIndex(startX, startY);
    const targetCell = cellIndex(targetX, targetY);
    if (reps[startCell] < 0 || reps[targetCell] < 0) return null;
    if (startCell === targetCell) return null;

    const total = cols * rows;
    const seen = new Int32Array(total).fill(-1);
    const parent = new Int32Array(total).fill(-1);
    const queue = new Int32Array(total);
    let head = 0, tail = 0;
    queue[tail++] = startCell;
    seen[startCell] = 0;
    const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    while (head < tail) {
        const current = queue[head++];
        if (current === targetCell) break;
        const cx = current % cols, cy = Math.floor(current / cols);
        for (const [dx, dy] of directions) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const next = ny * cols + nx;
            if (seen[next] !== -1 || reps[next] < 0) continue;
            seen[next] = seen[current] + 1;
            parent[next] = current;
            queue[tail++] = next;
        }
    }
    if (seen[targetCell] === -1) return null;

    const cells = [];
    let cursor = targetCell;
    while (cursor !== -1) {
        cells.push(cursor);
        if (cursor === startCell) break;
        cursor = parent[cursor];
    }
    cells.reverse();
    if (cells[0] !== startCell) return null;

    const waypoints = [{ x: startX, y: startY }];
    for (let index = 1; index < cells.length - 1; index++) {
        const tile = reps[cells[index]];
        if (tile < 0) return null;
        waypoints.push({ x: (tile % W) + 0.5, y: Math.floor(tile / W) + 0.5 });
    }
    waypoints.push({ x: targetX, y: targetY });

    const route = [];
    for (let index = 0; index < waypoints.length - 1; index++) {
        const from = waypoints[index], to = waypoints[index + 1];
        const segment = findPathDirect(from.x, from.y, to.x, to.y, HIERARCHICAL_LOCAL_CAP);
        if (!segment) return null;
        for (const node of segment) {
            if (!isWalkable(node.x, node.y)) return null;
            route.push(node);
        }
    }
    return route.length ? route : null;
}

function findHierarchicalPath(startX, startY, targetX, targetY) {
    if (frontierEnabled()) {
        const W = worldWidth(), H = worldHeight();
        const outside = (x, y) => x < 0 || y < 0 || x >= W || y >= H;
        if (outside(Math.floor(startX), Math.floor(startY)) || outside(Math.floor(targetX), Math.floor(targetY))) {
            return findLocalPathDirect(startX, startY, targetX, targetY);
        }
    }
    const reachable = getReachableTiles(startX, startY);
    if (!reachable) return null;
    // 16-tile cells keep refinement local; 8- and 4-tile cells are the
    // safety net around narrow coastlines and dense building footprints.
    for (const cellSize of [16, 8, 4]) {
        const grid = getHierarchicalGrid(cellSize, reachable);
        const route = hierarchicalRoute(grid, startX, startY, targetX, targetY);
        if (route) return route;
    }
    return null;
}

export function findPath(startX,startY,targetX,targetY,maxNodes=1800){
    // A world change invalidates old grids even when this particular search
    // never reaches the hierarchical fallback (for example, all-water terrain).
    const worldKey = walkabilityKey();
    invalidateWorldCache(worldKey);
    // Road construction changes travel costs without changing walkability, so
    // it is part of the route-cache epoch even though it is not part of the
    // reachability-grid key.
    const routeWorldKey = worldKey + ":" + (state.roads?.revision || 0) + ":" + (state.water?.revision || 0);
    if (pathResultWorldKey !== routeWorldKey) {
        pathResultCache.clear();
        pathResultWorldKey = routeWorldKey;
    }
    // findPathDirect floors both ends to tiles, so continuous sub-tile motion
    // must not produce a new cache key on every frame. Keying by the tiles the
    // search actually uses turns repeated blocked-steering attempts into hits
    // instead of running A* again for every resident.
    const cacheKey = Math.floor(startX) + "," + Math.floor(startY) + ","
        + Math.floor(targetX) + "," + Math.floor(targetY) + "," + maxNodes;
    if (pathResultCache.has(cacheKey)) {
        pathCacheStats.hits++;
        pathCacheStats.routeHits++;
        const cached = pathResultCache.get(cacheKey);
        return cached ? cached.slice() : cached;
    }
    pathCacheStats.routeMisses++;
    const legacyOutside = (x, y) => x < 0 || y < 0 || x >= worldWidth() || y >= worldHeight();
    const crossesChunk = Math.floor(startX / 32) !== Math.floor(targetX / 32) || Math.floor(startY / 32) !== Math.floor(targetY / 32);
    const frontierStraight = Math.hypot(targetX - startX, targetY - startY);
    // A dense local BFS on frontier ground samples procedural terrain for
    // every visited tile. A long route outside the legacy map would hit the
    // 6000-tile guard twice (direct and hierarchical) before the chunk router
    // even starts, freezing a low-end CPU for seconds when a carrier or new
    // building asks for a supply route. Beyond local walking range, hand the
    // request straight to the bounded global chunk router. Short same-chunk
    // walks keep the precise dense grid for bridges, doors and hazards.
    const frontierLong = frontierEnabled()
        && (legacyOutside(Math.floor(startX), Math.floor(startY)) || legacyOutside(Math.floor(targetX), Math.floor(targetY)))
        && frontierStraight > 16;
    let result = null;
    if (frontierLong) {
        lastDirectPathResult = "cap";
        pathCacheStats.chunkDirect++;
    } else {
        result = findPathDirect(startX,startY,targetX,targetY,maxNodes);
        // Only a search that hit the node guard gets the hierarchical retry.
        // Genuinely unreachable targets must stay cheap and return null.
        if (!result && lastDirectPathResult === "cap"
            && Math.max(Math.abs(targetX - startX), Math.abs(targetY - startY)) >= HIERARCHICAL_TRIGGER_DISTANCE) {
            result = findHierarchicalPath(startX,startY,targetX,targetY);
        }
    }
    // Global fallback: routes over signed world coordinates and unloaded
    // chunks use the bounded coarse chunk router instead of the legacy dense
    // grid or the capped local window. Existing buildings, hazards and bridge
    // roads are honoured through isChunkRouteWalkable.
    if (!result) {
        if (legacyOutside(Math.floor(startX), Math.floor(startY)) || legacyOutside(Math.floor(targetX), Math.floor(targetY)) || (crossesChunk && lastDirectPathResult === "cap")) {
            const chunkRoute = findChunkRoute(startX, startY, targetX, targetY, {
                maxNodes: Math.max(1200, Math.min(12000, Math.floor(maxNodes) * 2)),
                isWalkable: isChunkRouteWalkable,
            });
            if (chunkRoute.ok && chunkRoute.points.length) {
                result = chunkRoute.points.map(point => ({ x: point.x, y: point.y }));
                lastDirectPathResult = "found";
            }
        }
    }
    if (pathResultCache.size >= PATH_RESULT_CACHE_LIMIT) {
        pathResultCache.delete(pathResultCache.keys().next().value);
    }
    pathResultCache.set(cacheKey, result ? result.slice() : null);
    return result;
}

function followCachedPath(unit,dt,speedMultiplier=1,avoid={x:0,y:0}){
    const path=unit.path;
    if(!Array.isArray(path)||!path.length)return false;
    while(unit.pathIndex<path.length){
        const node=path[unit.pathIndex];
        if(Math.hypot(node.x-unit.x,node.y-unit.y)>=0.34)break;
        unit.pathIndex++;
    }
    if(unit.pathIndex>=path.length){unit.path=null;return false;}
    // If the next few nodes form a clear line, aim at the furthest one. This
    // removes the grid-node zigzag without cutting through a wall or shoreline.
    const node=lookAheadPathNode(unit,path);
    const dx=node.x-unit.x,dy=node.y-unit.y,dist=Math.hypot(dx,dy);
    if(dist<0.001){unit.pathIndex++;return true;}
    const speed=(UNIT_SPEED[unit.type]||1)*speedMultiplier,s=Math.min(1,dt*4);
    const steerX=dx/dist+(avoid.x||0)*0.78,steerY=dy/dist+(avoid.y||0)*0.78;
    const steerLength=Math.hypot(steerX,steerY)||1;
    unit.velocityX+=((steerX/steerLength)*speed-unit.velocityX)*s;
    unit.velocityY+=((steerY/steerLength)*speed-unit.velocityY)*s;
    let nx=unit.x+unit.velocityX*dt,ny=unit.y+unit.velocityY*dt;
    if(Math.hypot(node.x-nx,node.y-ny)<0.22){nx=node.x;ny=node.y;unit.velocityX=0;unit.velocityY=0;}
    if(!isWalkable(nx,ny,unit)){unit.path=null;unit.velocityX=0;unit.velocityY=0;return false;}
    unit.x=nx;unit.y=ny;unit.state="walk";unit.visualState="walk";
    if(Math.abs(unit.velocityX)>0.02)unit.facing=unit.velocityX>0?1:-1;
    return true;
}

function lineWalkable(unit, x, y) {
    const dx = x - unit.x, dy = y - unit.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.35));
    for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        if (!isWalkable(unit.x + dx * t, unit.y + dy * t, unit)) return false;
    }
    return true;
}

function lookAheadPathNode(unit, path) {
    const limit = Math.min(path.length - 1, unit.pathIndex + 4);
    for (let index = limit; index > unit.pathIndex; index--) {
        const candidate = path[index];
        if (lineWalkable(unit, candidate.x, candidate.y)) {
            unit.pathIndex = index;
            return candidate;
        }
    }
    return path[unit.pathIndex];
}

function separationSteer(unit, buckets, bucketSize, out = { x: 0, y: 0 }) {
    let ax = 0, ay = 0;
    const cx = Math.floor(unit.x / bucketSize), cy = Math.floor(unit.y / bucketSize);
    for (let bx = cx - 1; bx <= cx + 1; bx++) {
        for (let by = cy - 1; by <= cy + 1; by++) {
            const local = buckets.get(bx * BUCKET_STRIDE + by);
            if (!local) continue;
            for (const other of local) {
                if (other === unit || other.dead) continue;
                const ox = unit.x - other.x, oy = unit.y - other.y;
                const d2 = ox * ox + oy * oy;
                if (d2 >= 2.1025) continue;
                const d = Math.sqrt(d2);
                if (d < 0.0001) {
                    const direction = String(unit.id || "").localeCompare(String(other.id || "")) <= 0 ? 1 : -1;
                    ax += 0.55 * direction;
                    ay += 0.3;
                    continue;
                }
                const weight = (1.45 - d) / 1.45;
                ax += (ox / d) * weight;
                ay += (oy / d) * weight;
            }
        }
    }
    const length = Math.hypot(ax, ay);
    if (length > 1) { ax /= length; ay /= length; }
    out.x = ax; out.y = ay;
    return out;
}

function nearestLeisureSpot(unit) {
    let best = null, bestDistance = 24;
    for (const entity of state.entities) {
        if (entity.dead || !LEISURE_TYPES.has(entity.type)) continue;
        if (entity.construction && entity.construction.stage < 3) continue;
        const d = Math.hypot(unit.x - entity.x, unit.y - entity.y);
        if (d < bestDistance) { bestDistance = d; best = entity; }
    }
    return best;
}

function assignJob(villager,workplaces=null,workerCounts=new Map()) {
    const previousWorkplace=villager.workplace;
    // A one-shot fuel backfill owns this seat until the sick worker recovers.
    // Returning before the usual decrement/re-scan prevents a later refresh
    // from rotating the replacement into another building.
    if(Number(villager.fuelBackfillUntil)>state.tick&&previousWorkplace&&!previousWorkplace.dead){
        if(!villager.job){
            const entry=JOB_MAP.find(row=>row.building===previousWorkplace.type);
            villager.job=entry?entry.job:"worker";
        }
        villager.anchor={x:previousWorkplace.x,y:previousWorkplace.y};
        return;
    }
    // Fuel crews are a settlement lifeline, not a labour pool for the next
    // construction site. A woodcutter pulled onto a foundation during the
    // opening build-out used to stay a "builder" after it completed; the
    // lumber camp then sat empty while every hearth burned through its store.
    // Keep a healthy fuel assignment stable so the periodic job refresh cannot
    // silently stop logs, planks and firewood.
    if(previousWorkplace&&!previousWorkplace.dead&&FUEL_WORKPLACES.has(previousWorkplace.type)){
        const capacity=BUILDING_WORKFORCE[previousWorkplace.type]||0;
        const assigned=state.entities.filter(entity=>!entity.dead&&entity.type===TYPE.VILLAGER
            &&entity.workplace===previousWorkplace).length;
        if(capacity>0&&assigned<=capacity){
            if(!villager.job){
                const entry=JOB_MAP.find(row=>row.building===previousWorkplace.type);
                villager.job=entry?entry.job:"worker";
            }
            villager.workplace=previousWorkplace;
            villager.anchor={x:previousWorkplace.x,y:previousWorkplace.y};
            return;
        }
    }
    if(previousWorkplace)workerCounts.set(previousWorkplace,Math.max(0,(workerCounts.get(previousWorkplace)||0)-1));
    // Keep a healthy assignment instead of rerolling every few months. The old
    // distance-only scan repeatedly poached the sawyer for a nearer farm, so
    // the settlement stopped making planks and firewood after its first year.
    if (previousWorkplace && !previousWorkplace.dead) {
        const constructionCapacity = previousWorkplace.construction && previousWorkplace.construction.stage < 3 ? 2 : 0;
        const capacity = BUILDING_WORKFORCE[previousWorkplace.type] || constructionCapacity;
        const current = workerCounts.get(previousWorkplace) || 0;
        if (capacity > 0 && current < capacity) {
            workerCounts.set(previousWorkplace, current + 1);
            if (!villager.job) {
                const entry = JOB_MAP.find(row => row.building === previousWorkplace.type);
                villager.job = entry ? entry.job : "worker";
            }
            villager.workplace = previousWorkplace;
            villager.anchor = { x: previousWorkplace.x, y: previousWorkplace.y };
            return;
        }
    }
    let best = null, bestDist = Infinity, bestScore = Infinity;
    const preferredBuilding = villager.person?.activeGoal?.id === "secure_food" ? TYPE.FARM : null;
    for (const m of JOB_MAP) {
        const capacity=BUILDING_WORKFORCE[m.building]||0;
        for (const b of (workplaces?.get(m)||getEntitiesOfType(m.building))) {
            if((workerCounts.get(b)||0)>=capacity)continue;
            const d = Math.hypot(villager.x - b.x, villager.y - b.y);
            const fit = skillForJob(villager.person, m.job);
            const score = d + (preferredBuilding ? (m.building === preferredBuilding ? -12 : 8) : 0) - (fit - 50) * 0.12;
            if (score < bestScore) { bestScore = score; bestDist = d; best = { workplace: b, job: m.job }; }
        }
    }
    // Construction sites reserve up to two builders. They compete with normal
    // workplaces by distance so a new foundation is not ignored simply because
    // every resident already holds a production job.
    const constructionSites = state.entities.filter(entity =>
        !entity.dead && entity.isBuilding() && entity.construction && entity.construction.stage < 3 &&
        !entity.construction.paused && (workerCounts.get(entity) || 0) < 2
    );
    for (const site of constructionSites) {
        const d = Math.hypot(villager.x - site.x, villager.y - site.y);
        if (d > 40 || d >= bestDist - 6) continue;
        bestDist = d;
        best = { workplace: site, job: "builder" };
    }
    const nextWorkplace = best && bestDist <= 40 ? best.workplace : null;
    if(nextWorkplace)workerCounts.set(nextWorkplace,(workerCounts.get(nextWorkplace)||0)+1);
    if (villager.workplace !== nextWorkplace) {
        villager.routinePhase = 4; // First advance enters GO_TO_WORK instead of skipping it.
        villager.routineTimer = 1;
        villager.velocityX = 0;
        villager.velocityY = 0;
    }
    if (nextWorkplace) {
        villager.job = best.job;
        villager.workplace = nextWorkplace;
        villager.anchor = { x: nextWorkplace.x, y: nextWorkplace.y };
    } else {
        villager.job = "wanderer";
        villager.workplace = null;
        villager.anchor = { ...(villager.home || {x:villager.x,y:villager.y}) };
    }
}
