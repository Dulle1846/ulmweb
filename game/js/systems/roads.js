// Road network: compact tile data, deterministic route costs and versioned saves.
import { state } from "../core/state.js";
import { BUILDING_SIZE } from "../core/config.js";
import { isWaterAt, worldWidth, worldHeight, isExploredAt } from "../world/world.js";
import { frontierEnabled, sampleFrontier } from "../world/frontier.js";
import { isWorldTile, parseTileId, tileId } from "../world/coordinates.js";
import { addResource } from "./resources.js";
import { notifyTileChanged } from "../world/chunk-persistence.js";
import { SETTLEMENT_TERRITORY_RADIUS, getSettlementSeats, setSettlementObligationSummary } from "./settlement-owners.js";

export const ROAD_TYPES = Object.freeze({
    dirt: Object.freeze({ id:"dirt", label:"Dirt path", speed:1.08, travelCost:1.0, upkeep:0.0004, wear:4.2, repair:Object.freeze({wood:0.06,stone:0,gold:0}), cost:Object.freeze({wood:0.15,stone:0,gold:0}), color:"#a97849", edge:"#4e3526" }),
    gravel: Object.freeze({ id:"gravel", label:"Gravel road", speed:1.18, travelCost:0.9, upkeep:0.0008, wear:2.8, repair:Object.freeze({wood:0.04,stone:0.09,gold:0}), cost:Object.freeze({wood:0.1,stone:0.22,gold:0}), color:"#9a9b8c", edge:"#4e504b" }),
    paved: Object.freeze({ id:"paved", label:"Paved road", speed:1.35, travelCost:0.78, upkeep:0.0015, wear:1.8, repair:Object.freeze({wood:0.03,stone:0.14,gold:0.008}), cost:Object.freeze({wood:0.1,stone:0.38,gold:0.025}), color:"#68747a", edge:"#303a40" })
});
const ROAD_ORDER=Object.freeze({dirt:0,gravel:1,paved:2});
// One crossing rule is shared by bridge placement, the global chunk router and
// the long-distance road planner. Rivers and lake shores can be bridged; open
// water cannot.
export const BRIDGE_RIVER_MIN=0.08;
export const BRIDGE_LAKE_MIN=0.12;
export function isBridgeWater(h,sea,river,lake){
    const level=Number(sea)||Number(state.seaLevel)||0.33;
    return Number(h)<level&&((Number(river)||0)>BRIDGE_RIVER_MIN||(Number(lake)||0)>BRIDGE_LAKE_MIN);
}
const ROAD_CONDITION_FLOOR=10;
const ROAD_CONDITION_SOUND=95;
const ROAD_WEAR_TILE_LIMIT=5000;
const ROAD_YEAR_LIMIT=1_000_000;
let cachedRevision=-1;
let cachedTiles=[];
let routeDraftStart=null;
// A* asks for the cost of every neighbour on every expansion. Deriving that
// from the string-keyed tile object allocated two strings and re-normalized the
// road state for each query, which dominated pathfinding on the low-end
// profile. Cache the derived cost and speed in dense arrays for the current
// road revision instead. Both arrays use Float64 so values stay identical to
// the per-tile arithmetic.
let roadGridRevision=-1;
let roadGridState=null;
let roadGridWidth=0;
let roadGridHeight=0;
let roadTravelGrid=null;
let roadSpeedGrid=null;
// The dense grids index the founded rectangle. Roads outside it keep the same
// cost and speed in a sparse Map keyed by the durable tile ID, so negative and
// far tiles need no second world-sized array.
let roadFarTiles=new Map();

function roundCondition(value){
    return Math.round(Math.max(ROAD_CONDITION_FLOOR,Math.min(100,Number(value)||0))*10)/10;
}
function conditionPercent(value){
    const n=Number(value);
    return Number.isFinite(n)?Math.max(ROAD_CONDITION_FLOOR,Math.min(100,n)):100;
}
function conditionFactor(value){
    // A road never becomes impassable, but a rutted dirt path loses almost half
    // its speed advantage. New roads keep exactly their old multiplier.
    return 0.55+0.45*conditionPercent(value)/100;
}
function normalizeYear(value){
    const n=Math.floor(Number(value));
    return Number.isFinite(n)?Math.max(0,Math.min(ROAD_YEAR_LIMIT,n)):0;
}
function emptyCost(){return {wood:0,stone:0,gold:0};}
function roundedCost(cost){
    const result=emptyCost();
    for(const key of Object.keys(result))result[key]=Math.round(Math.max(0,Number(cost[key])||0)*1000)/1000;
    return result;
}
function tileRepairCost(tile){
    const condition=conditionPercent(tile.condition);
    if(condition>=ROAD_CONDITION_SOUND)return null;
    const missing=(100-condition)/100;
    const repair=ROAD_TYPES[tile.type]?.repair;
    if(!repair)return null;
    return {wood:(repair.wood||0)*missing,stone:(repair.stone||0)*missing,gold:(repair.gold||0)*missing};
}
// The nearest active settlement seat inside its bounded territory owns the
// tile. Equal distances resolve to the lower building id, never to iteration
// order, so the split is deterministic.
function seatForTile(tile,seats){
    let best=null,bestDistance=Infinity;
    for(const seat of seats){
        const distance=Math.hypot(seat.x-tile.x,seat.y-tile.y);
        if(distance>SETTLEMENT_TERRITORY_RADIUS+1e-9)continue;
        if(distance<bestDistance-1e-9||(Math.abs(distance-bestDistance)<=1e-9&&best&&seat.buildingId<best.buildingId)){
            best=seat;bestDistance=distance;
        }
    }
    return best;
}
function heldBySeat(seat){
    return {wood:Number(seat.stores?.wood)||0,stone:Number(seat.stores?.stone)||0,gold:Number(seat.treasury?.gold)||0};
}
function heldByCrown(){
    return {wood:Number(state.resources?.wood)||0,stone:Number(state.resources?.stone)||0,gold:Number(state.resources?.gold)||0};
}
function coversCost(held,cost){
    return Object.keys(cost).every(key=>(cost[key]||0)<=0||(Number(held[key])||0)+1e-9>=(cost[key]||0));
}
function shortfallOf(cost,held){
    const result=emptyCost();
    for(const key of Object.keys(result))result[key]=Math.round(Math.max(0,(cost[key]||0)-(Number(held[key])||0))*1000)/1000;
    return result;
}
function coveredOf(cost,held){
    const result=emptyCost();
    for(const key of Object.keys(result))result[key]=Math.round(Math.min(cost[key]||0,Number(held[key])||0)*1000)/1000;
    return result;
}
function groupRow(group){
    return {
        id:group.id,name:group.name,kind:group.kind,worn:group.tiles.length,
        cost:{...group.cost},held:{...group.held},covered:{...group.covered},
        shortfall:{...group.shortfall},affordable:group.affordable,
        lastRepair:group.seat?.lastRepair||null
    };
}
// One bounded walk over the worn tiles (already capped at the save limit)
// resolves every tile to its owning seat or to the crown wilderness pool.
function getRepairGroups(){
    const seats=getSettlementSeats();
    const bySeat=new Map();
    for(const seat of seats){
        bySeat.set(seat.buildingId,{kind:"settlement",id:seat.id,name:seat.name,seat,tiles:[],cost:emptyCost()});
    }
    const crown={kind:"crown",id:"crown",name:"Crown (wilderness)",seat:null,tiles:[],cost:emptyCost()};
    for(const tile of getRoadTiles().slice(0,ROAD_WEAR_TILE_LIMIT)){
        const perTile=tileRepairCost(tile);
        if(!perTile)continue;
        const seat=seatForTile(tile,seats);
        const group=seat?bySeat.get(seat.buildingId):crown;
        group.tiles.push(tile);
        for(const key of Object.keys(group.cost))group.cost[key]+=perTile[key];
    }
    const groups=[...bySeat.values()].filter(group=>group.tiles.length);
    if(crown.tiles.length)groups.push(crown);
    const totalCost=emptyCost();
    let totalTiles=0;
    for(const group of groups){
        group.cost=roundedCost(group.cost);
        group.held=group.kind==="crown"?heldByCrown():heldBySeat(group.seat);
        group.covered=coveredOf(group.cost,group.held);
        group.shortfall=shortfallOf(group.cost,group.held);
        group.affordable=coversCost(group.held,group.cost);
        for(const key of Object.keys(totalCost))totalCost[key]+=group.cost[key];
        totalTiles+=group.tiles.length;
    }
    return {groups,totalCost:roundedCost(totalCost),totalTiles};
}
function normalizeSurvey(source){
    if(!source||typeof source!=="object"||Array.isArray(source))return null;
    const year=normalizeYear(source.year);
    if(!year)return null;
    return {
        year,
        tiles:Math.max(0,Math.floor(Number(source.tiles)||0)),
        changed:Math.max(0,Math.floor(Number(source.changed)||0)),
        worn:Math.max(0,Math.floor(Number(source.worn)||0)),
        average:source.average==null?null:roundCondition(source.average),
        loss:Math.round(Math.max(0,Number(source.loss)||0)*10)/10,
        carriers:Math.max(0,Math.floor(Number(source.carriers)||0)),
        climate:String(source.climate||"temperate").slice(0,20)
    };
}
function normalizeRepair(source){
    if(!source||typeof source!=="object"||Array.isArray(source))return null;
    const year=normalizeYear(source.year);
    if(!year)return null;
    const cost=source.cost&&typeof source.cost==="object"?source.cost:{};
    return {
        year,
        tiles:Math.max(0,Math.floor(Number(source.tiles)||0)),
        cost:{
            wood:Math.max(0,Math.round((Number(cost.wood)||0)*1000)/1000),
            stone:Math.max(0,Math.round((Number(cost.stone)||0)*1000)/1000),
            gold:Math.max(0,Math.round((Number(cost.gold)||0)*1000)/1000)
        }
    };
}

function ensureRoadState(){
    if(!state.roads||typeof state.roads!=="object"||!state.roads.tiles){
        state.roads={version:1,revision:0,tiles:{},lastWearYear:0,lastWear:null,lastRepairYear:0,lastRepair:null};
    }
    const roads=state.roads;
    roads.lastWearYear=normalizeYear(roads.lastWearYear);
    roads.lastRepairYear=normalizeYear(roads.lastRepairYear);
    return roads;
}
function keyFor(x,y){return tileId(x,y);}
function tileFromKey(key){
    const point=parseTileId(key);
    if(!point)return null;
    if(frontierEnabled())return point;
    return point.x>=0&&point.y>=0&&point.x<worldWidth()&&point.y<worldHeight()?point:null;
}
function isBuildingFootprint(x,y){
    const cx=x+0.5,cy=y+0.5;
    return state.entities.some(entity=>{
        if(entity.dead||!entity.isBuilding?.())return false;
        const base=BUILDING_SIZE[entity.type]||{w:1,h:1};
        const scale=Math.max(0.25,Math.min(6,Number(entity.footprintScale)||1));
        const halfW=base.w*scale/2,halfH=base.h*scale/2;
        const centerX=entity.x+0.5,centerY=entity.y+0.5;
        return cx>=centerX-halfW&&cx<centerX+halfW&&cy>=centerY-halfH&&cy<centerY+halfH;
    });
}
function costDelta(target,existing){
    const result={wood:0,stone:0,gold:0};
    for(const resource of Object.keys(result)){
        result[resource]=Math.round(((target.cost[resource]||0)-(existing?.cost?.[resource]||0))*1000)/1000;
    }
    return result;
}
function canAfford(delta){
    return Object.entries(delta).every(([resource,amount])=>amount<=0||(Number(state.resources?.[resource])||0)+1e-9>=amount);
}
function applyCost(delta){
    for(const [resource,amount] of Object.entries(delta)){
        if(amount===0)continue;
        // addResource owns clamping and the per-tick ledger. Road costs and
        // refunds must not bypass it with direct state.resources writes.
        addResource(resource,-amount);
    }
}
function bumpRevision(){
    const roads=ensureRoadState();
    roads.revision=(roads.revision||0)+1;
    cachedRevision=-1;
}

export function getRoadAt(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!isWorldTile(tx,ty))return null;
    const tile=ensureRoadState().tiles[keyFor(tx,ty)];
    return tile&&ROAD_TYPES[tile.type]?tile:null;
}

// Terrain-derived engineering class of a persisted road tile. Bridges are
// stored explicitly when built; mountain passes and forest paths follow from
// the same deterministic ground sample the frontier uses, so no extra tile
// ledger is needed and the class survives reload unchanged.
function roadSampleAt(tx,ty){
    try{
        return sampleFrontier(tx+0.5,ty+0.5,state.worldOptions,{ground:true});
    }catch{
        return null;
    }
}

export function roadStructureAt(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!isWorldTile(tx,ty))return null;
    const tile=ensureRoadState().tiles[keyFor(tx,ty)];
    if(!tile||!ROAD_TYPES[tile.type])return null;
    if(tile.structure==="bridge")return "bridge";
    const row=roadSampleAt(tx,ty);
    if(!row)return "road";
    const sea=Number(row.sea)||Number(state.seaLevel)||0.33;
    if(row.h<sea||Number(row.river)>0.2||Number(row.lake)>0.3)return "bridge";
    if(Number(row.relief)>0.66||Number(row.h)>0.78)return "mountain-pass";
    const biome=String(row.biome||"");
    if(biome==="forest"||biome==="dense-forest"||biome==="taiga"||biome==="swamp"||biome==="jungle")return "forest-path";
    return "road";
}

// A bridge crosses a river, lake shore or narrow water tile. Open sea is still
// refused. The tile keeps the normal road shape plus an explicit bridge tag so
// reload restores the same crossing.

function ensureRoadGrids(){
    // The settled fast path must not normalise state on every A* query. The
    // previous shape called ensureRoadState() first, which rewrote two year
    // fields even when the revisioned grids were already valid, so the docs'
    // "no re-normalisation per query" claim was false. Check the live object
    // and its revision before touching state; any invalid/missing object still
    // falls through to the owned normaliser below.
    const current=state.roads;
    const width=worldWidth(),height=worldHeight();
    if(roadTravelGrid&&current&&roadGridState===current&&roadGridRevision===current.revision
        &&roadGridWidth===width&&roadGridHeight===height)return;
    const roads=ensureRoadState();
    if(roadTravelGrid&&roadGridState===roads&&roadGridRevision===roads.revision
        &&roadGridWidth===width&&roadGridHeight===height)return;
    if(!roadTravelGrid||roadGridWidth!==width||roadGridHeight!==height){
        roadTravelGrid=new Float64Array(width*height);
        roadSpeedGrid=new Float64Array(width*height);
        roadGridWidth=width;
        roadGridHeight=height;
    }else{
        roadTravelGrid.fill(0);
        roadSpeedGrid.fill(0);
    }
    roadFarTiles.clear();
    for(const key of Object.keys(roads.tiles)){
        const tile=roads.tiles[key];
        const style=ROAD_TYPES[tile?.type];
        const point=tileFromKey(key);
        if(!style||!point)continue;
        const factor=conditionFactor(tile.condition);
        const speed=style.speed*factor;
        const travelCost=style.travelCost/factor;
        if(point.x>=0&&point.y>=0&&point.x<width&&point.y<height){
            const index=point.y*width+point.x;
            roadTravelGrid[index]=travelCost;
            roadSpeedGrid[index]=speed;
        }else{
            roadFarTiles.set(key,{speed,travelCost});
        }
    }
    roadGridRevision=roads.revision;
    roadGridState=roads;
}

export function getRoadSpeedMultiplier(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!isWorldTile(tx,ty))return 1;
    ensureRoadGrids();
    if(tx<0||ty<0||tx>=roadGridWidth||ty>=roadGridHeight){
        return roadFarTiles.get(keyFor(tx,ty))?.speed||1;
    }
    const speed=roadSpeedGrid[ty*roadGridWidth+tx];
    return speed>0?speed:1;
}

export function getRoadTravelCost(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!isWorldTile(tx,ty))return 1.25;
    ensureRoadGrids();
    if(tx<0||ty<0||tx>=roadGridWidth||ty>=roadGridHeight){
        return roadFarTiles.get(keyFor(tx,ty))?.travelCost||1.25;
    }
    const cost=roadTravelGrid[ty*roadGridWidth+tx];
    return cost>0?cost:1.25;
}

export function getRoadCount(){
    return Object.keys(ensureRoadState().tiles).length;
}

export function getRoadUpkeepTotal(){
    // Wear is a real maintenance liability: a rutted road needs emergency
    // patching before the next season. New roads keep the old exact upkeep.
    return getRoadTiles().reduce((total,tile)=>{
        const style=ROAD_TYPES[tile.type];
        if(!style)return total;
        const wear=1-conditionPercent(tile.condition)/100;
        return total+style.upkeep*(1+wear*1.5);
    },0);
}

export function getRoadRepairCost(){
    return getRepairGroups().totalCost;
}

export function getRoadOwnershipSnapshot(){
    const repair=getRepairGroups();
    return {
        totalCost:repair.totalCost,
        totalTiles:repair.totalTiles,
        settlements:repair.groups.filter(group=>group.kind==="settlement").map(groupRow),
        wilderness:repair.groups.some(group=>group.kind==="crown")?groupRow(repair.groups.find(group=>group.kind==="crown")):null
    };
}

export function getRoadConditionSnapshot(){
    const roads=ensureRoadState();
    const tiles=getRoadTiles();
    const byType={};
    let sum=0,worn=0,worst=100;
    for(const tile of tiles.slice(0,ROAD_WEAR_TILE_LIMIT)){
        const condition=conditionPercent(tile.condition);
        sum+=condition;
        worst=Math.min(worst,condition);
        if(condition<ROAD_CONDITION_SOUND)worn++;
        const entry=byType[tile.type]||(byType[tile.type]={tiles:0,sum:0,worn:0,average:100});
        entry.tiles++;
        entry.sum+=condition;
        if(condition<ROAD_CONDITION_SOUND)entry.worn++;
    }
    for(const entry of Object.values(byType))entry.average=roundCondition(entry.sum/Math.max(1,entry.tiles));
    const repair=getRepairGroups();
    const settlements=repair.groups.filter(group=>group.kind==="settlement").map(groupRow);
    const wildernessGroup=repair.groups.find(group=>group.kind==="crown");
    const repairAffordable=repair.groups.some(group=>group.affordable);
    return {
        tiles:tiles.length,
        average:tiles.length?roundCondition(sum/tiles.length):null,
        worst:tiles.length?roundCondition(worst):null,
        worn,
        sound:Math.max(0,tiles.length-worn),
        byType,
        repairCost:repair.totalCost,
        repairAffordable,
        affordableTiles:repair.groups.filter(group=>group.affordable).reduce((total,group)=>total+group.tiles.length,0),
        settlements,
        wilderness:wildernessGroup?groupRow(wildernessGroup):null,
        obligation:{
            tiles:repair.totalTiles,
            owed:repair.totalCost,
            covered:roundedCost(repair.groups.reduce((total,group)=>{for(const key of Object.keys(total))total[key]+=group.covered[key];return total;},emptyCost())),
            shortfall:roundedCost(repair.groups.reduce((total,group)=>{for(const key of Object.keys(total))total[key]+=group.shortfall[key];return total;},emptyCost())),
            shortSeats:repair.groups.filter(group=>group.kind==="settlement"&&!group.affordable).map(group=>group.name)
        },
        lastWear:normalizeSurvey(roads.lastWear),
        lastRepair:normalizeRepair(roads.lastRepair)
    };
}

// One bounded annual survey. It reads the existing carrier count and climate,
// never scans entities or jobs, and caps the walked tiles at the save limit.
export function updateRoadWear(){
    const roads=ensureRoadState();
    const year=Math.max(1,Math.min(ROAD_YEAR_LIMIT,Math.floor(Number(state.year)||1)));
    if(Number(roads.lastWearYear)>=year)return roads.lastWear;
    const tiles=getRoadTiles().slice(0,ROAD_WEAR_TILE_LIMIT);
    const carriers=Math.max(0,Math.min(64,Array.isArray(state.city?.logistics?.carriers)?state.city.logistics.carriers.length:0));
    const climate=String(state.worldOptions?.climate||"temperate");
    const climateFactor=climate==="snowlands"?1.3:climate==="tropical"?1.15:climate==="coastlands"?1.1:1;
    const haulFactor=1+Math.min(0.9,carriers*0.08);
    if(!tiles.length){
        roads.lastWearYear=year;
        roads.lastWear={year,tiles:0,changed:0,worn:0,average:null,loss:0,carriers,climate};
        assessRoadObligations(year);
        return roads.lastWear;
    }
    let sum=0,changed=0,worn=0,loss=0;
    for(const tile of tiles){
        const style=ROAD_TYPES[tile.type];
        if(!style)continue;
        const before=conditionPercent(tile.condition);
        const next=roundCondition(before-style.wear*haulFactor*climateFactor);
        if(next<before){
            roads.tiles[tile.x+":"+tile.y].condition=next;
            changed++;
            loss+=before-next;
        }
        sum+=next;
        if(next<ROAD_CONDITION_SOUND)worn++;
    }
    roads.lastWearYear=year;
    roads.lastWear={year,tiles:tiles.length,changed,worn,average:roundCondition(sum/tiles.length),loss:Math.round(loss*10)/10,carriers,climate};
    if(changed)bumpRevision();
    const obligation=assessRoadObligations(year);
    if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("kac:road-survey",{detail:{...roads.lastWear,obligation}}));
    return roads.lastWear;
}

// One click resolves every owner's obligation in a fixed order: settlement
// seats by building id, then the crown wilderness pool. An owner that cannot
// cover its full bill repairs nothing, so no road is silently patched with
// materials that owner does not hold.
export function repairWornRoads(){
    const roads=ensureRoadState();
    const year=Math.max(1,Math.min(ROAD_YEAR_LIMIT,Math.floor(Number(state.year)||1)));
    const repair=getRepairGroups();
    if(!repair.totalTiles)return {ok:false,reason:"All roads are sound",cost:repair.totalCost,repaired:0,groups:[],shortfalls:[],obligation:repair.totalCost};
    const paid=emptyCost();
    const repairedGroups=[];
    const shortfalls=[];
    let repaired=0;
    for(const group of repair.groups){
        if(!group.tiles.length)continue;
        if(!group.affordable){
            shortfalls.push({id:group.id,name:group.name,kind:group.kind,tiles:group.tiles.length,cost:{...group.cost},shortfall:{...group.shortfall}});
            continue;
        }
        if(group.kind==="settlement"){
            group.seat.stores.wood=Math.round(Math.max(0,group.seat.stores.wood-group.cost.wood)*1e6)/1e6;
            group.seat.stores.stone=Math.round(Math.max(0,group.seat.stores.stone-group.cost.stone)*1e6)/1e6;
            group.seat.treasury.gold=Math.round(Math.max(0,group.seat.treasury.gold-group.cost.gold)*1e6)/1e6;
            group.seat.lastRepairYear=year;
            group.seat.lastRepair={year,tiles:group.tiles.length,cost:{...group.cost}};
        }else{
            applyCost(group.cost);
        }
        for(const tile of group.tiles)roads.tiles[tile.x+":"+tile.y].condition=100;
        for(const key of Object.keys(paid))paid[key]+=group.cost[key];
        repaired+=group.tiles.length;
        repairedGroups.push({id:group.id,name:group.name,kind:group.kind,tiles:group.tiles.length,cost:{...group.cost}});
    }
    if(!repaired){
        return {ok:false,reason:"No settlement can cover its worn roads",cost:repair.totalCost,repaired:0,groups:[],shortfalls,obligation:repair.totalCost};
    }
    const totalPaid=roundedCost(paid);
    roads.lastRepairYear=year;
    roads.lastRepair={year,tiles:repaired,cost:{...totalPaid}};
    bumpRevision();
    return {ok:true,repaired,cost:totalPaid,groups:repairedGroups,shortfalls,obligation:repair.totalCost};
}

export function assessRoadObligations(surveyYear=null){
    const repair=getRepairGroups();
    const year=normalizeYear(surveyYear)||Math.max(1,Math.min(ROAD_YEAR_LIMIT,Math.floor(Number(state.year)||1)));
    const summary={year,tiles:repair.totalTiles,owed:repair.totalCost,covered:emptyCost(),shortfall:emptyCost(),settlements:0,shortSeats:[]};
    for(const group of repair.groups){
        if(group.kind==="settlement"){
            group.seat.lastObligation={year,tiles:group.tiles.length,cost:{...group.cost},covered:{...group.covered},shortfall:{...group.shortfall}};
            summary.settlements++;
            if(!group.affordable)summary.shortSeats.push(group.name);
        }
        for(const key of Object.keys(summary.covered)){
            summary.covered[key]+=group.covered[key];
            summary.shortfall[key]+=group.shortfall[key];
        }
    }
    summary.covered=roundedCost(summary.covered);
    summary.shortfall=roundedCost(summary.shortfall);
    setSettlementObligationSummary(summary);
    return summary;
}

export function getRoadTiles(){
    const roads=ensureRoadState();
    if(cachedRevision!==roads.revision){
        cachedTiles=Object.entries(roads.tiles).map(([key,tile])=>{
            const point=tileFromKey(key);
            return point?{...point,...tile}:null;
        }).filter(Boolean).sort((a,b)=>a.y-b.y||a.x-b.x);
        cachedRevision=roads.revision;
    }
    return cachedTiles;
}

export function getRoadBuildCost(type,x=null,y=null){
    const target=ROAD_TYPES[type];
    if(!target)return null;
    const existing=Number.isInteger(x)&&Number.isInteger(y)?getRoadAt(x,y):null;
    return costDelta(target,existing?ROAD_TYPES[existing.type]:null);
}

export function placeRoad(x,y,type="dirt"){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y)),target=ROAD_TYPES[type];
    if(!target)return {ok:false,reason:"Unknown road type"};
    if(!Number.isInteger(tx)||!Number.isInteger(ty))return {ok:false,reason:"Outside the realm"};
    if(frontierEnabled()){
        if(!isWorldTile(tx,ty))return {ok:false,reason:"Outside the realm"};
    }else if(tx<0||ty<0||tx>=worldWidth()||ty>=worldHeight())return {ok:false,reason:"Outside the realm"};
    if(!isExploredAt(tx,ty))return {ok:false,reason:"Explore this land first"};
    if(isWaterAt(tx+0.5,ty+0.5))return {ok:false,reason:"Roads cannot cross deep water"};
    if(isBuildingFootprint(tx,ty))return {ok:false,reason:"A building occupies this tile"};
    const roads=ensureRoadState(),key=keyFor(tx,ty),existing=roads.tiles[key];
    if(existing?.type===type)return {ok:false,reason:"Road already exists here"};
    if(existing&&ROAD_ORDER[type]<=ROAD_ORDER[existing.type])return {ok:false,reason:"Choose a higher road tier to upgrade"};
    const delta=costDelta(target,existing?ROAD_TYPES[existing.type]:null);
    if(!canAfford(delta))return {ok:false,reason:"Not enough materials for this road"};
    applyCost(delta);
    roads.tiles[key]={type,builtAtTick:state.tick||0,condition:100};
    bumpRevision();
    // A road on the frontier may be built in a chunk that never leaves the
    // resident data cache. Mark the chunk dirty so the debounced batch save
    // persists the edit without waiting for an eviction or the page exit.
    notifyTileChanged(tx,ty);
    state.statistics.totalRoadTilesBuilt=(state.statistics.totalRoadTilesBuilt||0)+1;
    return {ok:true,upgraded:Boolean(existing),x:tx,y:ty,type};
}

// Roads laid by the regional materialiser belong to the same persisted network
// as player roads, but they do not charge the treasury or require the crown to
// have surveyed the tile first. Exploration, water and building checks still
// hold; existing roads are never overwritten.
export function layMaterializedRoad(x,y,type="dirt"){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y)),target=ROAD_TYPES[type]||ROAD_TYPES.dirt;
    if(!Number.isInteger(tx)||!Number.isInteger(ty)||!isWorldTile(tx,ty))return {ok:false,reason:"Outside the realm"};
    if(isWaterAt(tx+0.5,ty+0.5))return {ok:false,reason:"Roads cannot cross deep water"};
    if(isBuildingFootprint(tx,ty))return {ok:false,reason:"A building occupies this tile"};
    const roads=ensureRoadState(),key=keyFor(tx,ty),existing=roads.tiles[key];
    if(existing)return {ok:true,existing:true,x:tx,y:ty,type:existing.type};
    roads.tiles[key]={type:target.id||type,builtAtTick:state.tick||0,condition:100};
    bumpRevision();
    return {ok:true,existing:false,x:tx,y:ty,type:target.id||type};
}

export function placeBridge(x,y,type="gravel"){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y)),target=ROAD_TYPES[type];
    if(!target)return {ok:false,reason:"Unknown road type"};
    if(!Number.isInteger(tx)||!Number.isInteger(ty))return {ok:false,reason:"Outside the realm"};
    if(frontierEnabled()){
        if(!isWorldTile(tx,ty))return {ok:false,reason:"Outside the realm"};
    }else if(tx<0||ty<0||tx>=worldWidth()||ty>=worldHeight())return {ok:false,reason:"Outside the realm"};
    if(!isExploredAt(tx,ty))return {ok:false,reason:"Explore this land first"};
    if(isBuildingFootprint(tx,ty))return {ok:false,reason:"A building occupies this tile"};
    const row=roadSampleAt(tx,ty);
    const water=isWaterAt(tx+0.5,ty+0.5);
    const river=Number(row?.river)||0,lake=Number(row?.lake)||0;
    const sea=Number(row?.sea)||Number(state.seaLevel)||0.33;
    const ford=water&&isBridgeWater(row?.h,sea,river,lake);
    if(water&&!ford&&Number(row?.h)<sea-0.06)return {ok:false,reason:"Open sea is too deep for a bridge"};
    if(water&&!ford)return {ok:false,reason:"A bridge needs a river or lake crossing"};
    if(!water&&river<=0.2&&lake<=0.3)return {ok:false,reason:"A bridge needs a river or lake crossing"};
    const roads=ensureRoadState(),key=keyFor(tx,ty),existing=roads.tiles[key];
    if(existing?.type===type&&existing.structure==="bridge")return {ok:false,reason:"Bridge already exists here"};
    const baseDelta=costDelta(target,existing?ROAD_TYPES[existing.type]:null);
    const delta={};
    for(const [resource,amount] of Object.entries(baseDelta))delta[resource]=Math.round(amount*(existing?1:1.9)*1000)/1000;
    if(!canAfford(delta))return {ok:false,reason:"Not enough materials for this bridge"};
    applyCost(delta);
    roads.tiles[key]={type,builtAtTick:state.tick||0,condition:100,structure:"bridge"};
    bumpRevision();
    notifyTileChanged(tx,ty);
    state.statistics.totalRoadTilesBuilt=(state.statistics.totalRoadTilesBuilt||0)+1;
    return {ok:true,upgraded:Boolean(existing),x:tx,y:ty,type,structure:"bridge"};
}

export function removeRoad(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!Number.isInteger(tx)||!Number.isInteger(ty)||(!isWorldTile(tx,ty))||(!frontierEnabled()&&(tx<0||ty<0||tx>=worldWidth()||ty>=worldHeight())))return {ok:false,reason:"Outside the realm"};
    const roads=ensureRoadState(),key=keyFor(tx,ty),existing=roads.tiles[key];
    if(!existing)return {ok:false,reason:"No road on this tile"};
    const cost=ROAD_TYPES[existing.type].cost;
    for(const [resource,amount] of Object.entries(cost)){
        const refund=amount*0.25;
        if(refund>0)addResource(resource,refund);
    }
    delete roads.tiles[key];
    bumpRevision();
    notifyTileChanged(tx,ty);
    return {ok:true,x:tx,y:ty,refund:cost};
}

// Volcanic destruction removes the road without a salvage refund. The normal
// player-facing removeRoad() keeps its 25% material refund.
export function destroyRoad(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!Number.isInteger(tx)||!Number.isInteger(ty)||(!isWorldTile(tx,ty))||(!frontierEnabled()&&(tx<0||ty<0||tx>=worldWidth()||ty>=worldHeight())))return {ok:false,reason:"Outside the realm"};
    const roads=ensureRoadState(),key=keyFor(tx,ty),existing=roads.tiles[key];
    if(!existing)return {ok:false,reason:"No road on this tile"};
    delete roads.tiles[key];
    bumpRevision();
    return {ok:true,x:tx,y:ty,type:existing.type};
}

export function setRoadBuildMode(type){
    if(type!=="remove"&&type!=="route"&&!ROAD_TYPES[type])return false;
    routeDraftStart=null;
    state.roadBuildMode=type;
    return true;
}
export function clearRoadBuildMode(){state.roadBuildMode=null;routeDraftStart=null;}
export function getRoadBuildMode(){return state.roadBuildMode==="remove"||state.roadBuildMode==="route"||ROAD_TYPES[state.roadBuildMode]?state.roadBuildMode:null;}
export function getRoadRouteStart(){return routeDraftStart?{...routeDraftStart}:null;}
export function setRoadRouteStart(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!Number.isInteger(tx)||!Number.isInteger(ty))return null;
    routeDraftStart={x:tx,y:ty};
    return {...routeDraftStart};
}
export function clearRoadRouteStart(){routeDraftStart=null;}

export function serializeRoads(){
    const roads=ensureRoadState();
    const tiles={};
    for(const [key,tile] of Object.entries(roads.tiles)){
        if(tileFromKey(key)&&ROAD_TYPES[tile.type]){
            tiles[key]={type:tile.type,builtAtTick:Math.max(0,Math.floor(Number(tile.builtAtTick)||0)),condition:conditionPercent(tile.condition)};
            if(tile.structure==="bridge")tiles[key].structure="bridge";
        }
    }
    return {
        version:1,
        revision:Math.max(0,Math.floor(Number(roads.revision)||0)),
        lastWearYear:normalizeYear(roads.lastWearYear),
        lastWear:normalizeSurvey(roads.lastWear),
        lastRepairYear:normalizeYear(roads.lastRepairYear),
        lastRepair:normalizeRepair(roads.lastRepair),
        tiles
    };
}

export function restoreRoads(snapshot){
    const next={version:1,revision:0,tiles:{},lastWearYear:0,lastWear:null,lastRepairYear:0,lastRepair:null};
    if(snapshot&&typeof snapshot==="object"&&snapshot.version===1&&snapshot.tiles&&typeof snapshot.tiles==="object"){
        for(const [key,tile] of Object.entries(snapshot.tiles).slice(0,5000)){
            if(!tileFromKey(key)||!tile||!ROAD_TYPES[tile.type])continue;
            next.tiles[key]={type:tile.type,builtAtTick:Math.max(0,Math.floor(Number(tile.builtAtTick)||0)),condition:conditionPercent(tile.condition)};
            if(tile.structure==="bridge")next.tiles[key].structure="bridge";
        }
        next.revision=Math.max(0,Math.floor(Number(snapshot.revision)||0));
        next.lastWearYear=normalizeYear(snapshot.lastWearYear);
        next.lastWear=normalizeSurvey(snapshot.lastWear);
        next.lastRepairYear=normalizeYear(snapshot.lastRepairYear);
        next.lastRepair=normalizeRepair(snapshot.lastRepair);
    }
    state.roads=next;
    state.roadBuildMode=null;
    routeDraftStart=null;
    cachedRevision=-1;
    return getRoadCount();
}
