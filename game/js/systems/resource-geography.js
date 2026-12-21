// Deterministic, compact per-tile resource geography.
// Durable state is limited to sparse changes from the seed-generated baseline.
import { state } from "../core/state.js";
import { WORLD_W,WORLD_H,BIOME } from "../core/config.js";
import {
    FOREST_TYPES, forestSightProfile, forestSnowDepthAt, forestStandAt, forestTypeFromIndex, forestTypeIndex,
} from "../world/forest-ecology.js";
import { forestStewardshipAt, forestSuccessionAt } from "./forest-succession.js";
import { seasonalState } from "../world/season.js";
import { swampWorkUseAt } from "../world/swamp-works.js";
import { mountainWorkUseAt, mountainWorkAt } from "../world/mountain-works.js";
import { volcanoWorkUseAt, volcanoWorkAt } from "../world/volcano-works.js";
import { volcanoProfileAt } from "../world/volcano-ecology.js";
import { snowProfileAt } from "../world/snow-ecology.js";
import { transitionMovementFactorAt } from "../world/transition-biomes.js";
import { vegetationMovementFactorAt } from "../world/vegetation-density.js";
import { getCrossBiomeMovementFactorAt } from "./cross-biome-state.js";
import { FOREST_MODEL_SAVE_VERSION, forestRegenerationFor } from "../world/forest-model.js";
import { sacredGroveTileAt } from "../world/sacred-groves.js";
import {
    FRONTIER_CHUNK, FRONTIER_LIMIT, frontierEnabled, frontierInLegacy,
    sampleFrontier,
} from "../world/frontier.js";
import { chunkDomains, chunkTileEcology } from "../world/chunk-generation.js";
import { chunkBaseline, ensureRegionalChunk } from "./regional-simulation.js";

const VERSION=1;
// Resource placement and terrain detail ask for isolated tiles. Sample those
// tiles directly from the continuous field and cache only their compact
// reading, so walking into a forested frontier never bakes a whole 32 x 32
// chunk on the main thread for a single tree. The caches are bounded and keyed
// by the world identity; they never become a second world model or save data.
const FRONTIER_RESOURCE_TILE_LIMIT=768;
const FRONTIER_RESOURCE_DOMAIN_LIMIT=32;
const frontierResourceTiles=new Map();
const frontierResourceDomains=new Map();
const unitClamp=value=>Math.min(1,Math.max(0,Number(value)||0));

function frontierResourceReading(tx,ty){
    const seed=Number(state.worldSeed)||1;
    const version=state.frontier?.generatorVersion||0;
    const epoch=Number(state.worldEpoch)||0;
    const key=[seed,version,epoch,tx,ty].join("|");
    let reading=frontierResourceTiles.get(key);
    if(reading)return reading;
    const cx=Math.floor(tx/FRONTIER_CHUNK),cy=Math.floor(ty/FRONTIER_CHUNK);
    const lx=tx-cx*FRONTIER_CHUNK,ly=ty-cy*FRONTIER_CHUNK;
    const sample=sampleFrontier(tx+0.5,ty+0.5,state.worldOptions,{ground:true});
    const domainKey=[seed,version,cx,cy].join("|");
    let domains=frontierResourceDomains.get(domainKey);
    if(!domains){
        domains=chunkDomains(seed,cx,cy);
        frontierResourceDomains.set(domainKey,domains);
        if(frontierResourceDomains.size>FRONTIER_RESOURCE_DOMAIN_LIMIT){
            frontierResourceDomains.delete(frontierResourceDomains.keys().next().value);
        }
    }
    const ecology=chunkTileEcology(seed,cx,cy,lx,ly,sample,domains);
    reading={
        h:unitClamp(sample.h),
        m:unitClamp(sample.m),
        sea:Number(state.seaLevel)||0.33,
        river:unitClamp(sample.river),
        lake:unitClamp(sample.lake),
        fertility:unitClamp(sample.fertility),
        vegetation:ecology.vegetation,
        habitat:ecology.habitat,
    };
    frontierResourceTiles.set(key,reading);
    if(frontierResourceTiles.size>FRONTIER_RESOURCE_TILE_LIMIT){
        frontierResourceTiles.delete(frontierResourceTiles.keys().next().value);
    }
    return reading;
}

function worldW(){return Number(state.worldW)||WORLD_W;}
function worldH(){return Number(state.worldH)||WORLD_H;}
function cellCount(){return worldW()*worldH();}

function clamp(value,min,max){return Math.max(min,Math.min(max,value));}
function hash32(seed,index,salt){
    let value=(Number(seed)>>>0)^Math.imul(index+1,0x9e3779b1)^salt;
    value=Math.imul(value^(value>>>16),0x7feb352d);
    value=Math.imul(value^(value>>>15),0x846ca68b);
    return (value^(value>>>16))>>>0;
}
function unitHash(seed,index,salt){return hash32(seed,index,salt)/0x100000000;}
function tileIndex(x,y){return y*worldW()+x;}
function readTile(x,y){
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!Number.isInteger(tx)||!Number.isInteger(ty)||tx<0||ty<0||tx>=worldW()||ty>=worldH())return null;
    return {x:tx,y:ty,index:tileIndex(tx,ty)};
}
// Sample the same terrain maps used by the renderer without importing world.js:
// world.js already owns resource generation, so a reverse import would create a
// needless module cycle just to read three scalar fields.
function sampleTerrain(tx,ty){
    // Outside the legacy rectangle there is no array to read. Use the same
    // analytic field as the renderer so geology, forestry and placement all see
    // one continuous world instead of a silent zero at the old edge.
    if(frontierEnabled()&&!frontierInLegacy(tx,ty)){
        const sample=sampleFrontier(tx+0.5,ty+0.5);
        return {height:sample.h,moisture:sample.m,temperature:sample.t};
    }
    const res=Number(state.terrainResolution)||1;
    const width=Number(state.terrainPixW)||0,height=Number(state.terrainPixH)||0;
    const px=Math.floor((tx+0.5)*res),py=Math.floor((ty+0.5)*res);
    if(!width||!height||px<0||py<0||px>=width||py>=height)return {height:0,moisture:0.5,temperature:0.55};
    const index=py*width+px;
    const hazardMoisture=Number(state.hazardMoisture?.get(tx+":"+ty))||0;
    return {
        height:Number(state.heightMap?.[index])||0,
        moisture:clamp((Number(state.moistureMap?.[index])||0)+hazardMoisture,0,1),
        temperature:clamp(Number(state.temperatureMap?.[index] ?? 0.55)||0,0,1),
    };
}
// One exported sample keeps the geology layer on the exact same terrain read
// as the resource layer instead of opening a second sampling path.
export function getTerrainSampleAt(tx,ty){return sampleTerrain(tx,ty);}
let validatedGeography=null,validatedWorldW=0,validatedWorldH=0;
function ensureGeography(){
    const geo=state.resourceGeography;
    // The hot path calls this for almost every tile query. Comparing the two
    // world dimensions directly avoids three nested helper calls on a realm
    // whose geography has already been validated.
    if(geo&&geo===validatedGeography&&state.worldW===validatedWorldW&&state.worldH===validatedWorldH)return geo;
    const cells=cellCount();
    if(!geo||geo.version!==VERSION||!(geo.forestStock instanceof Uint16Array)||geo.forestStock.length!==cells){
        throw new Error("Resource geography has not been generated for this realm.");
    }
    validatedGeography=geo;validatedWorldW=state.worldW;validatedWorldH=state.worldH;
    return geo;
}

// The terrain detail layer is cached because a full woodland redraw is costly.
// Forest stock is not part of that cache key, so a player-driven planting or
// felling must invalidate it explicitly. Quantising to visible stages avoids
// rebuilding the whole layer for every single sapling while still exposing the
// cut-over -> young wood transition and the later density gains.
function forestVisualBucket(stock,capacity){
    const cap=Number(capacity);
    if(!Number.isFinite(cap)||cap<=0)return 0;
    const ratio=clamp(Number(stock)/cap,0,1);
    return ratio<=0?0:1+Math.ceil(ratio*10);
}
function regionalWoodGain(stand){
    return Math.max(0.45,Math.min(1.5,Number(stand?.regionalEffects?.timber)||1));
}
function noteForestVisualChange(before,capacity,after){
    if(forestVisualBucket(before,capacity)===forestVisualBucket(after,capacity))return;
    state.forestVisualRevision=(Number(state.forestVisualRevision)||0)+1;
}

let generatedGeographyCache=null;
const geoHashScratch=new Float32Array(1);
const geoHashBits=new Uint32Array(geoHashScratch.buffer);
function hashWorldArray(hash,arr){
    if(!arr)return hash;
    hash=Math.imul(hash^arr.length,16777619)>>>0;
    if(ArrayBuffer.isView(arr)&&arr.BYTES_PER_ELEMENT===4){
        const words=new Uint32Array(arr.buffer,arr.byteOffset,arr.length);
        for(let i=0;i<words.length;i++)hash=Math.imul(hash^words[i],16777619)>>>0;
    }else{
        for(let i=0;i<arr.length;i++){
            geoHashScratch[0]=Number(arr[i])||0;
            hash=Math.imul(hash^geoHashBits[0],16777619)>>>0;
        }
    }
    return hash;
}

export function generateResourceGeography(seed=state.worldSeed){
    const resolution=Number(state.terrainResolution)||0;
    const width=Number(state.terrainPixW)||0;
    const height=Number(state.terrainPixH)||0;
    const heights=state.heightMap,moistures=state.moistureMap;
    if(!resolution||!width||!height||!heights||!moistures||heights.length!==width*height||moistures.length!==width*height){
        throw new Error("Terrain must be generated before resource geography.");
    }
    const worldSeed=Number.isSafeInteger(Number(seed))&&Number(seed)>0?Number(seed)>>>0:1;
    let inputHash=2166136261;
    inputHash=hashWorldArray(inputHash,heights);
    inputHash=hashWorldArray(inputHash,moistures);
    inputHash=hashWorldArray(inputHash,state.temperatureMap);
    const options=state.worldOptions||{};
    // Only these saved options feed generation. A full JSON dump changed key
    // order and default fields after a load, missing the cache on exactly the
    // cold-start reload it exists to speed up.
    const optionKey=[options.climate||"temperate",options.forests??52,options.resources??50,options.fertility??55].join("|");
    const cacheKey=[VERSION,FOREST_MODEL_SAVE_VERSION,worldSeed,width,height,resolution,state.worldW,state.worldH,Number(state.seaLevel)||0,optionKey,inputHash].join("|");
    if(generatedGeographyCache&&generatedGeographyCache.key===cacheKey){
        const cached=generatedGeographyCache;
        const forestCapacity=cached.forestCapacity.slice();
        const forestStock=cached.forestStock.slice();
        const stoneCapacity=cached.stoneCapacity.slice();
        const stoneStock=cached.stoneStock.slice();
        state.resourceGeography={version:VERSION,seed:worldSeed,forestCapacity,forestStock,forestKind:cached.forestKind.slice(),forestAge:cached.forestAge.slice(),stoneCapacity,stoneStock,fertility:cached.fertility.slice(),waterAccess:cached.waterAccess.slice(),forestCapacityBase:forestCapacity.slice(),stoneCapacityBase:stoneCapacity.slice(),capacitySnapshot:false};
        return state.resourceGeography;
    }
    const count=cellCount();
    const forestCapacity=new Uint16Array(count);
    const forestStock=new Uint16Array(count);
    const forestKind=new Uint8Array(count);
    const forestAge=new Uint8Array(count);
    const stoneCapacity=new Uint16Array(count);
    const stoneStock=new Uint16Array(count);
    const fertility=new Uint8Array(count);
    const waterAccess=new Uint8Array(count);
    const forestShift=((state.worldOptions?.forests??52)-50)*0.0016;
    // Woodland begins at the grassy lower slopes, not only at the old .78
    // render-biome threshold. The moisture-gated presence below still keeps
    // dry grassland open and lets lowland alluvial/alder woods hold stock.
    const forestLine=BIOME.GRASS-forestShift;
    const sea=Number(state.seaLevel)||BIOME.SHALLOW_WATER;
    const resourceBias=((state.worldOptions?.resources??50)-50)*0.004;
    const fertilityBias=((state.worldOptions?.fertility??55)-50)*0.003;
    const W=worldW(),H=worldH();
    for(let y=0;y<H;y++){
        for(let x=0;x<W;x++){
            const index=tileIndex(x,y);
            const px=clamp(Math.floor((x+0.5)*resolution),0,width-1);
            const py=clamp(Math.floor((y+0.5)*resolution),0,height-1);
            const mapIndex=py*width+px;
            const h=Number(heights[mapIndex])||0;
            const moisture=clamp(Number(moistures[mapIndex])||0,0,1);
            const temperature=clamp(Number(state.temperatureMap?.[mapIndex] ?? 0.55)||0,0,1);
            if(h<sea)waterAccess[index]=1;

            // Forest stands follow the same ecology model as the renderer. The
            // capacity is not one universal number: an old oakwood holds more
            // timber than a thin birch grove, and a burn scar holds less.
            const climate=state.worldOptions?.climate||"temperate";
            // Savanna trees grow on the grassy plains below the closed-forest
            // line as well as on the slopes above it. Without this belt a
            // lowland savanna start has no harvestable woodland at all: no
            // lumberjacks, no logs and no firewood for the settlement.
            const savannaBelt=climate==="savanna"&&h>=sea+0.012;
            // Wetland carr begins at the shore, not at the dry forest line.
            // Alder and willow stands can therefore occupy the low, wet belt
            // below the ordinary woodland threshold.
            const swampBelt=climate==="swamp"&&h>=sea+0.008;
            // Mountain forest begins on the lower slopes and climbs to the
            // resource rock line; the ecological tree line is rendered by
            // mountain-render.js, while this layer only carries harvestable wood.
            const mountainBelt=climate==="mountain"&&h>=sea+0.01;
            // Coastal woodland starts just above the beach, not only on the
            // inland forest line. These are the wind-pruned pine, alder and
            // sea-buckthorn stands the coast renderer draws; without this belt
            // a lowland coastal start had no harvestable fuel at all.
            const coastalBelt=climate==="coastal"&&h>=sea+0.006;
            // Snowland woodland starts at the shore as well as above the
            // ordinary forest line: a new snow realm needs fuel within reach
            // of its first sawmill, not only on distant high ground.
            const snowBelt=climate==="snow"&&h>=sea+0.006;
            // Tropical mangrove and floodplain woodland begin at the shore,
            // below the ordinary forest line. Without this belt a tropical
            // realm had no harvestable mangrove at all, even though its
            // coastal ecology renders the tidal fringe.
            const tropicalMangroveBelt=climate==="tropical"&&h>=sea+0.004&&h<forestLine&&moisture>=0.58;
            if((h>=forestLine||savannaBelt||swampBelt||mountainBelt||coastalBelt||snowBelt||tropicalMangroveBelt)&&h<BIOME.ROCK){
                const density=climate==="savanna"
                    ?clamp((h-sea)/Math.max(0.001,BIOME.ROCK-sea),0,1)
                    :clamp((h-forestLine)/Math.max(0.001,BIOME.ROCK-forestLine),0,1);
                if(climate==="swamp"){
                    // Carr is a ribbon of alder and willow through open wetland,
                    // not a closed dry forest. Only a minority of wet tiles
                    // carries harvestable stems; the rest stays reed, sedge or
                    // open water. Capacity is low but the wood is real.
                    const carrChance=0.16+moisture*0.18+density*0.08;
                    if(unitHash(worldSeed,index,0x5357414d)<carrChance){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(12,Math.min(120,Math.round((24+moisture*42+density*26+unitHash(worldSeed,index,0x53574350)*24)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex("swamp-carr");
                            forestAge[index]=2;
                        }
                    }
                }else if(climate==="savanna"){
                    // Savanna is an open woodland, not a closed forest. A small
                    // fraction of the grassy belt carries harvestable acacia,
                    // camelthorn and riparian timber; the rest stays grass.
                    const groveChance=0.045+density*0.08+moisture*0.045;
                    if(unitHash(worldSeed,index,0x53415641)<groveChance){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(20,Math.min(90,Math.round((34+density*30+moisture*22+unitHash(worldSeed,index,0x53415652)*22)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex("savanna-woodland");
                            forestAge[index]=2;
                        }
                    }
                }else if(climate==="tundra"){
                    // Tundra carries only scattered scrub: enough for a little
                    // fuel, fencing and repair timber, never a closed canopy.
                    // Keep it sparse and much smaller than a woodland stand so
                    // the resource layer matches the open tundra renderer.
                    const scrubChance=0.055+density*0.07+moisture*0.035;
                    if(unitHash(worldSeed,index,0x54554e44)<scrubChance){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(4,Math.min(36,Math.round((8+density*12+moisture*8+unitHash(worldSeed,index,0x54534352)*10)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            // The renderer and survey must agree: tundra scrub is
                            // always subalpine scrub, never a disturbance label
                            // such as "Drought-stressed Pine".
                            forestKind[index]=forestTypeIndex("subalpine-scrub");
                            forestAge[index]=1;
                        }
                    }
                }else if(climate==="coastal"){
                    // Coastal woodland is a broken belt of wind-shaped trees and
                    // scrub behind the beach. It is deliberately patchy so open
                    // dunes, salt marsh and cliffs remain open, but it is real
                    // harvestable woodland for fuel and repairs.
                    const presence=0.18+density*0.2+moisture*0.22+resourceBias;
                    if(unitHash(worldSeed,index,0x434f4154)<presence){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(18,Math.min(160,Math.round((30+density*42+moisture*34+unitHash(worldSeed,index,0x434f4350)*26)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex(stand.type);
                            forestAge[index]=stand.ageClass==="ancient"?3:stand.ageClass==="young"?1:2;
                        }
                    }
                }else if(climate==="snow"){
                    // Snowland woodland is a real but broken belt of spruce,
                    // pine and bare deciduous trees. Deep snow keeps the
                    // understory sparse; the timber line still supplies fuel,
                    // repairs and winter work.
                    const presence=0.16+density*0.2+moisture*0.16+resourceBias;
                    if(unitHash(worldSeed,index,0x534e4f57)<presence){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(8,Math.min(80,Math.round((16+density*24+moisture*22+unitHash(worldSeed,index,0x534e4f58)*18)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex("subalpine-scrub");
                            forestAge[index]=1;
                        }
                    }
                }else if(climate==="mountain"){
                    // Montane and subalpine stands are real but thinner than a
                    // lowland wood. The tree line and bare rock stay open.
                    const presence=0.28+density*0.26+moisture*0.18+resourceBias;
                    if(unitHash(worldSeed,index,0x4d544e46)<presence){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(8,Math.min(160,Math.round((18+density*54+moisture*32+unitHash(worldSeed,index,0x4d544e50)*28)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex(stand.type);
                            forestAge[index]=stand.ageClass==="ancient"?3:stand.ageClass==="young"?1:2;
                        }
                    }
                }else if(climate==="tropical"&&h<forestLine){
                    // Low, wet tropical ground is mangrove, palm and floodplain
                    // woodland. Keep it patchy so the tidal fringe and the open
                    // delta remain visible, but make the timber real.
                    const presence=0.32+moisture*0.34+resourceBias;
                    if(unitHash(worldSeed,index,0x4d414e47)<presence){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const capacity=Math.max(18,Math.min(150,Math.round((28+moisture*50+unitHash(worldSeed,index,0x4d414e48)*34)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex(stand.type);
                            forestAge[index]=stand.ageClass==="ancient"?3:stand.ageClass==="young"?1:2;
                        }
                    }
                }else{
                    const presence=0.42+density*0.34+moisture*0.18+resourceBias;
                    if(unitHash(worldSeed,index,0x46525354)<presence){
                        const stand=forestStandAt(x+0.5,y+0.5,{
                            seed:worldSeed, moisture, temperature, height:h,
                            climate, forests:state.worldOptions?.forests??52,
                            stockRatio:1, rockLine:BIOME.ROCK,
                        });
                        if(stand.forest){
                            const base=35+density*85+moisture*55+unitHash(worldSeed,index,0x46434150)*45;
                            const capacity=Math.max(1,Math.min(65535,Math.round(base*(0.68+stand.productivity*0.6)*regionalWoodGain(stand))));
                            forestCapacity[index]=capacity;
                            forestStock[index]=capacity;
                            forestKind[index]=forestTypeIndex(stand.type);
                            forestAge[index]=stand.ageClass==="ancient"?3:stand.ageClass==="young"?1:2;
                        }
                    }
                }
            }

            // Stone deposits are clustered in rocky highlands, not on every rock tile.
            if(h>=BIOME.ROCK&&h<BIOME.SNOW&&unitHash(worldSeed,index,0x53544f4e)<0.52+resourceBias){
                const elevation=clamp((h-BIOME.ROCK)/Math.max(0.001,BIOME.SNOW-BIOME.ROCK),0,1);
                const capacity=60+Math.floor(elevation*260+unitHash(worldSeed,index,0x53434150)*180);
                stoneCapacity[index]=capacity;
                stoneStock[index]=capacity;
            }

            // Fertility is a derived terrain property; it is not a consumable node.
            if(h>=BIOME.SAND&&h<=BIOME.DENSE_GRASS){
                fertility[index]=Math.round(clamp(0.18+moisture*0.72+(0.58-h)*0.28+fertilityBias,0,1)*100);
            }
        }
    }
    // Some lowland seeds have no rocky highlands at all. Without a guaranteed
    // starter outcrop their quarries and every stone building are dead on
    // arrival. Seed a small deterministic outcrop on open land near the world
    // centre only when the capital region has no stone at all; existing
    // highland deposits keep their generated values.
    const centerX=Math.floor(W/2),centerY=Math.floor(H/2);
    let stoneNearCenter=false;
    for(let radius=0;radius<=10&&!stoneNearCenter;radius++){
        for(let oy=-radius;oy<=radius&&!stoneNearCenter;oy++){
            for(let ox=-radius;ox<=radius&&!stoneNearCenter;ox++){
                if(Math.max(Math.abs(ox),Math.abs(oy))!==radius)continue;
                const x=centerX+ox,y=centerY+oy;
                if(x<0||y<0||x>=W||y>=H)continue;
                if(stoneCapacity[tileIndex(x,y)]>0)stoneNearCenter=true;
            }
        }
    }
    if(!stoneNearCenter){
        let seeded=0;
        for(let radius=4;radius<=Math.max(W,H)&&seeded<7;radius++){
            for(let oy=-radius;oy<=radius&&seeded<7;oy++){
                for(let ox=-radius;ox<=radius&&seeded<7;ox++){
                    if(Math.max(Math.abs(ox),Math.abs(oy))!==radius)continue;
                    const x=centerX+ox,y=centerY+oy;
                    if(x<0||y<0||x>=W||y>=H)continue;
                    const index=tileIndex(x,y);
                    if(stoneCapacity[index]>0)continue;
                    const px=clamp(Math.floor((x+0.5)*resolution),0,width-1);
                    const py=clamp(Math.floor((y+0.5)*resolution),0,height-1);
                    const h=Number(heights[py*width+px])||0;
                    if(h<sea+0.012)continue;
                    const capacity=140+Math.floor(unitHash(worldSeed,index,0x53544152)*120);
                    stoneCapacity[index]=capacity;
                    stoneStock[index]=capacity;
                    seeded++;
                }
            }
        }
    }
    // The generated capacities are the baseline for sparse save deltas. Hazard
    // terrain may permanently lower a tile's capacity; keeping the baseline in
    // memory (never in the save) lets serialization write only changed tiles.
    // Keep one immutable baseline for the last generated terrain, so loading a
    // realm with the same seed does not rerun the full per-tile stand scan.
    generatedGeographyCache={key:cacheKey,forestCapacity:forestCapacity.slice(),forestStock:forestStock.slice(),forestKind:forestKind.slice(),forestAge:forestAge.slice(),stoneCapacity:stoneCapacity.slice(),stoneStock:stoneStock.slice(),fertility:fertility.slice(),waterAccess:waterAccess.slice()};
    state.resourceGeography={version:VERSION,seed:worldSeed,forestCapacity,forestStock,forestKind,forestAge,stoneCapacity,stoneStock,fertility,waterAccess,forestCapacityBase:forestCapacity.slice(),stoneCapacityBase:stoneCapacity.slice(),capacitySnapshot:false};
    return state.resourceGeography;
}

// Fauna asks for the same handful of habitat fields every simulated day. The
// full node carries snow, sight, goods and work-factor fields that wildlife
// never reads, and rebuilding the deterministic stand per herd was the single
// largest tick cost. This cache keeps the habitat fields only while the exact
// inputs that produce the stand are unchanged (stock, capacity and succession
// age), so it cannot mask a harvest, fire or regrowth event.
// A 160×160 realm can hold more than 13k forest tiles at the default forest
// coverage. The old 12k ceiling cleared the whole derived cache near the end of
// a full pressure pass, so the next fauna day rebuilt stands it had just
// computed. Keep a full default forest map resident; the cache is still
// bounded and is invalidated by geography, succession, climate and forest
// option changes.
const HABITAT_CACHE_LIMIT = 20000;
let habitatCacheGeography = null;
let habitatCacheSuccession = null;
let habitatCacheRevision = -1;
let habitatCacheClimate = null;
let habitatCacheForests = null;
const habitatCache = new Map();
const MOVEMENT_CACHE_LIMIT = 2048;
const forestMovementCache = new Map();
const mountainMovementCache = new Map();
const volcanoMovementCache = new Map();
const snowMovementCache = new Map();
const swampMovementCache = new Map();
const volcanoTacticsCache = new Map();

export function clearForestHabitatCache() {
    habitatCache.clear();
    habitatCacheGeography = null;
    habitatCacheSuccession = null;
    habitatCacheRevision = -1;
    habitatCacheClimate = null;
    habitatCacheForests = null;
    // Movement and tactics share the habitat's seed/tile keys but not its
    // identity guards. A restored realm can present the same seed, day and
    // stock revision as the realm it replaced, so all derived travel views
    // must be dropped with the habitat view.
    forestMovementCache.clear();
    mountainMovementCache.clear();
    volcanoMovementCache.clear();
    snowMovementCache.clear();
    swampMovementCache.clear();
    volcanoTacticsCache.clear();
    jungleTacticsCache.clear();
}
export function forestMovementCacheStats() {
    return {
        habitat: habitatCache.size,
        forest: forestMovementCache.size,
        mountain: mountainMovementCache.size,
        volcano: volcanoMovementCache.size,
        snow: snowMovementCache.size,
        swamp: swampMovementCache.size,
        volcanoTactics: volcanoTacticsCache.size,
        jungleTactics: jungleTacticsCache.size
    };
}

export function getForestHabitatAt(x, y) {
    const point = readTile(x, y);
    if (!point) {
        const node = getResourceNodeAt(Math.floor(Number(x)), Math.floor(Number(y)));
        return node?.forestStand ? {
            x: node.x, y: node.y,
            forestStock: node.forestStock, forestCapacity: node.forestCapacity,
            forestStand: node.forestStand, forestStandSeed: node.forestStandSeed,
            forestSuccession: node.forestSuccession,
            forestDynamics: node.forestDynamics,
            frontier: true,
        } : null;
    }
    const geo = ensureGeography();
    const i = point.index;
    const capacity = geo.forestCapacity[i];
    if (!capacity) return null;
    const succession = forestSuccessionAt(point.x, point.y);
    const revision = Math.max(0, Math.floor(Number(state.forestSuccession?.revision) || 0));
    const climate = state.worldOptions?.climate || "temperate";
    const forests = state.worldOptions?.forests ?? 52;
    if (habitatCacheGeography !== geo || habitatCacheSuccession !== state.forestSuccession
        || habitatCacheRevision !== revision
        || habitatCacheClimate !== climate || habitatCacheForests !== forests) {
        habitatCache.clear();
        habitatCacheGeography = geo;
        habitatCacheSuccession = state.forestSuccession;
        habitatCacheRevision = revision;
        habitatCacheClimate = climate;
        habitatCacheForests = forests;
    }
    const stock = geo.forestStock[i];
    const cached = habitatCache.get(i);
    if (cached && cached.stock === stock && cached.capacity === capacity
        && cached.successionKind === (succession?.kind || null)
        && cached.successionAge === (succession?.age ?? null)) {
        return cached.habitat;
    }
    const node = getResourceNodeAt(point.x, point.y);
    const habitat = node ? {
        x: node.x, y: node.y,
        forestStock: node.forestStock, forestCapacity: node.forestCapacity,
        forestStand: node.forestStand, forestStandSeed: node.forestStandSeed,
        forestSuccession: node.forestSuccession,
        forestDynamics: node.forestDynamics,
    } : null;
    if (habitatCache.size >= HABITAT_CACHE_LIMIT) habitatCache.clear();
    habitatCache.set(i, {
        stock, capacity,
        successionKind: succession?.kind || null,
        successionAge: succession?.age ?? null,
        habitat,
    });
    return habitat;
}

// Movement is a real forest cost, not only a gathering work factor. The cache
// keeps the 30 Hz villager/carrier loop cheap: the key changes only when the
// tile, stock or world changes, so repeated steps over the same ground are a
// Map lookup rather than a stand rebuild.
function terrainMovementFactorAt(x, y) {
    const climate = state.worldOptions?.climate || "temperate";
    // Deep snow and the spring thaw are route costs, not a cosmetic overlay.
    // The tundra profile has no timber traffic to price, so this cheap scalar
    // check runs before any tile lookup and stays unchanged for other worlds.
    if (climate === "tundra") {
        const seasonal = seasonalState(Number(state.dayOfYear) || 0, "tundra");
        const thaw = seasonal.season === 0 ? (1 - seasonal.greenUp) * 0.12 : 0;
        return clamp(1 - seasonal.snowCover * 0.34 - thaw, 0.58, 1);
    }
    // The savanna wet season makes tracks and floodplains heavy; the dry
    // season leaves hard, fast ground. This is a cheap seasonal route cost,
    // not a second terrain walk.
    // The taiga's deep snow and long spring melt make forest transport a real
    // seasonal cost. Frozen ground in midwinter is easier, but the thaw is slow.
    if (climate === "taiga") {
        const seasonal = seasonalState(Number(state.dayOfYear) || 0, "taiga");
        const thaw = seasonal.season === 0 ? (1 - seasonal.greenUp) * 0.16 : 0;
        return clamp(1 - seasonal.snowCover * 0.3 - thaw, 0.56, 1);
    }
    if (climate === "savanna") {
        const seasonal = seasonalState(Number(state.dayOfYear) || 0, "savanna");
        const wet = clamp(seasonal.greenUp + (seasonal.season === 0 ? 0.18 : 0), 0, 1);
        return clamp(1 - wet * 0.12, 0.86, 1);
    }
    // Wetland carr is slow all year, and the spring flood is the worst season
    // for carts and pack animals. The floor keeps a route possible; the effect
    // is a genuine cost, not an impassable wall.
    if (climate === "swamp") {
        const tx = Math.floor(x), ty = Math.floor(y);
        const key = (Number(state.worldSeed) || 0) + ":" + tx + ":" + ty
            + ":" + Math.floor(Number(state.dayOfYear) || 0)
            + ":" + (Number(state.swampWorks?.revision) || 0);
        const cached = swampMovementCache.get(key);
        if (cached !== undefined) return cached;
        const seasonal = seasonalState(Number(state.dayOfYear) || 0, "swamp");
        const flood = seasonal.season === 0 ? (1 - seasonal.greenUp) * 0.16 : 0;
        const works = swampWorkUseAt(tx, ty);
        const boardwalk = works.boardwalk ? 0.18 : 0;
        const drained = works.drained ? 0.05 : 0;
        const factor = clamp(0.72 - seasonal.snowCover * 0.08 - flood + boardwalk + drained, 0.54, 0.94);
        if (swampMovementCache.size >= MOVEMENT_CACHE_LIMIT) swampMovementCache.clear();
        swampMovementCache.set(key, factor);
        return factor;
    }
    // Volcanic ground is priced by the same profile the renderer and survey
    // use: fresh lava, ash, unstable crevices and steep cones cost time, while
    // a built road or bridge restores a practical route. The works revision is
    // part of the cache key so a new quarry or road takes effect immediately.
    if (climate === "snow") {
        const key = (Number(state.worldSeed) || 0) + ":" + Math.floor(x) + ":" + Math.floor(y)
            + ":" + Math.floor(Number(state.dayOfYear) || 0);
        const cached = snowMovementCache.get(key);
        if (cached !== undefined) return cached;
        const tx = Math.floor(x), ty = Math.floor(y);
        const terrain = sampleTerrain(tx, ty);
        const profile = snowProfileAt(tx + 0.5, ty + 0.5, {
            seed: Number(state.worldSeed) || 1, moisture: terrain.moisture,
            temperature: terrain.temperature, height: terrain.height,
            climate: "snow", seaLevel: Number(state.seaLevel) || 0.33,
            dayOfYear: Number(state.dayOfYear) || 0, year: Number(state.year) || 1,
            weather: state.weather || "clear", wind: 1,
            use: { road: Boolean(state.roads?.tiles?.[tx + ":" + ty]) },
        });
        const factor = clamp(Number(profile?.hazards?.movement) || 1, 0.28, 1);
        if (snowMovementCache.size >= MOVEMENT_CACHE_LIMIT) snowMovementCache.clear();
        snowMovementCache.set(key, factor);
        return factor;
    }
    if (climate === "volcanic") {
        const key = (Number(state.worldSeed) || 0) + ":" + Math.floor(x) + ":" + Math.floor(y)
            + ":" + Math.floor(Number(state.dayOfYear) || 0) + ":" + (Number(state.volcanoWorks?.revision) || 0);
        const cached = volcanoMovementCache.get(key);
        if (cached !== undefined) return cached;
        const tx = Math.floor(x), ty = Math.floor(y);
        const terrain = sampleTerrain(tx, ty);
        const profile = volcanoProfileAt(tx + 0.5, ty + 0.5, {
            seed: Number(state.worldSeed) || 1, moisture: terrain.moisture,
            temperature: terrain.temperature, height: terrain.height,
            climate: "volcanic", seaLevel: Number(state.seaLevel) || 0.33,
            dayOfYear: Number(state.dayOfYear) || 0, year: Number(state.year) || 1,
            weather: state.weather || "clear", wind: 1, use: volcanoWorkUseAt(tx, ty),
        });
        const factor = clamp(Number(profile?.hazards?.movement) || 1, 0.32, 1);
        if (volcanoMovementCache.size >= MOVEMENT_CACHE_LIMIT) volcanoMovementCache.clear();
        volcanoMovementCache.set(key, factor);
        return factor;
    }
    // Steep mountain ground costs real travel time. The cache key includes the
    // day and the works revision, so a new switchback or bridge takes effect
    // immediately without adding a second route simulation.
    if (climate === "mountain") {
        const key = (Number(state.worldSeed) || 0) + ":" + Math.floor(x) + ":" + Math.floor(y)
            + ":" + Math.floor(Number(state.dayOfYear) || 0) + ":" + (Number(state.mountainWorks?.revision) || 0);
        const cached = mountainMovementCache.get(key);
        if (cached !== undefined) return cached;
        const tx = Math.floor(x), ty = Math.floor(y);
        const h = sampleTerrain(tx, ty).height || 0;
        const hx = sampleTerrain(tx + 1, ty).height || h;
        const hy = sampleTerrain(tx, ty + 1).height || h;
        const slope = clamp(Math.hypot(hx - h, hy - h) * 24, 0, 1);
        const works = mountainWorkUseAt(x, y);
        const seasonal = seasonalState(Number(state.dayOfYear) || 0, "mountain");
        const factor = clamp(1 - slope * 0.38 - seasonal.snowCover * 0.16 - Math.max(0, h - 0.5) * 0.18
            + (works.road ? 0.26 : 0) + (works.bridge ? 0.12 : 0) + (works.terraced ? 0.05 : 0), 0.34, 1);
        if (mountainMovementCache.size >= MOVEMENT_CACHE_LIMIT) mountainMovementCache.clear();
        mountainMovementCache.set(key, factor);
        return factor;
    }
    if (climate !== "tropical") return 1;
    const point = readTile(x, y);
    if (!point) return 1;
    const geo = ensureGeography();
    if (!geo.forestCapacity[point.index]) return 1;
    const key = (Number(state.worldSeed) || 0) + ":" + point.x + ":" + point.y
        + ":" + geo.forestStock[point.index] + ":" + geo.forestCapacity[point.index];
    const cached = forestMovementCache.get(key);
    if (cached !== undefined) return cached;
    const node = getResourceNodeAt(point.x, point.y);
    const hazard = node?.forestHazard;
    const jungle = node?.forestJungleNavigation;
    const forestFactor = hazard
        ? clamp(1 - (Number(hazard.movement) || 0) * 0.26 - (Number(hazard.flood) || 0) * 0.1, 0.55, 1)
        : 1;
    // An animal trail, passage or clearing is a real opening through the
    // undergrowth, not just a sight flag. It removes most of the jungle's
    // movement penalty, while a closed wall retains it.
    const jungleLandscape = node?.forestJungleLandscape;
    const openJunglePath = Boolean(jungleLandscape?.openPath
        || jungleLandscape?.clearing || jungleLandscape?.hiddenGlade
        || jungleLandscape?.animalTrail || jungleLandscape?.passage);
    const rawJungleSpeed = Math.max(1, Number(jungle?.movementFactor) || 1);
    const adjustedJungleSpeed = openJunglePath ? 1 + (rawJungleSpeed - 1) * 0.35 : rawJungleSpeed;
    const jungleFactor = jungle ? clamp(1 / adjustedJungleSpeed, 0.55, 1) : 1;
    // Keep a floor on the combined route cost: dense jungle is slow, but a
    // carrier must still make progress and existing tropical movement
    // contracts remain compatible.
    const factor = clamp(forestFactor * jungleFactor, 0.55, 1);
    if (forestMovementCache.size >= MOVEMENT_CACHE_LIMIT) forestMovementCache.clear();
    forestMovementCache.set(key, factor);
    return factor;
}

// Resident walk speed keeps the historical terrain factor. An ecotone may
// change the look and yield of the ground underfoot without re-timing every
// household errand and birth in the long campaign.
export function getForestMovementFactorAt(x, y) {
    return terrainMovementFactorAt(x, y);
}

// Route speed combines the same climate/forest terrain with the named ecotone.
// Expeditions (and any future caravan consumer) pay this cost; the ecotone
// helper is cached per tile and only rebuilds when the year, stock, succession
// or atlas changes, so a route query stays a Map hit in steady state.
export function getRouteMovementFactorAt(x, y) {
    const base = terrainMovementFactorAt(x, y);
    const transition = transitionMovementFactorAt(x, y);
    // 1.2.18: a dense understory is a real route cost. Residents keep the
    // historical terrain factor; only expedition/caravan routes read this
    // small additional multiplier, so household errands and the long campaign
    // remain stable.
    const vegetation = vegetationMovementFactorAt(x, y);
    // 1.2.21: the regional survey's movement multiplier is the same number
    // the biome panel prints. It is cached by year/season/region state, so an
    // expedition path read does not scan terrain per tile.
    const biome = getCrossBiomeMovementFactorAt(x, y);
    return clamp(base * transition * vegetation * biome, 0.2, 1.08);
}

// Combat and tactical travel ask for the compact jungle navigation profile.
// The helper never builds a second stand: it reuses the cached resource node
// and returns only scalar values, with a tiny tile cache for raid loops.
const JUNGLE_TACTICS_CACHE_LIMIT = 2048;
const jungleTacticsCache = new Map();

export function getJungleTacticsAt(x, y) {
    const point = readTile(x, y);
    if (!point) return null;
    let geo;
    try { geo = ensureGeography(); } catch { return null; }
    if (!geo.forestCapacity[point.index]) return null;
    const key = (Number(state.worldSeed) || 0) + ":" + point.x + ":" + point.y
        + ":" + geo.forestStock[point.index] + ":" + geo.forestCapacity[point.index];
    if (jungleTacticsCache.has(key)) return jungleTacticsCache.get(key);
    const node = getResourceNodeAt(point.x, point.y);
    const result = node?.forestJungleNavigation || null;
    if (jungleTacticsCache.size >= JUNGLE_TACTICS_CACHE_LIMIT) jungleTacticsCache.clear();
    jungleTacticsCache.set(key, result);
    return result;
}

// Compact mountain defence/burden values used by combat and the survey. The
// plateau and cliff give the defender a real advantage; roads and fortified
// passes reduce the attacker's supply burden. No per-tile object is retained.
export function getMountainTacticsAt(x, y) {
    if ((state.worldOptions?.climate || "temperate") !== "mountain") return null;
    const point = readTile(x, y);
    if (!point) return null;
    const works = mountainWorkAt(point.x, point.y) || {};
    const h = sampleTerrain(point.x, point.y).height || 0;
    const hx = sampleTerrain(point.x + 1, point.y).height || h;
    const hy = sampleTerrain(point.x, point.y + 1).height || h;
    const slope = clamp(Math.hypot(hx - h, hy - h) * 24, 0, 1);
    const snowCover = Number(seasonalState(Number(state.dayOfYear) || 0, "mountain").snowCover) || 0;
    // The same route cost the villagers pay is now exposed to combat. Raiders
    // and pack trains climb the exact slope, snow and bridge/switchback state
    // the economy uses instead of moving at lowland speed through a pass.
    const movementFactor = terrainMovementFactorAt(point.x, point.y);
    return {
        defenceBonus: clamp(0.2 + slope * 0.3 + Math.max(0, h - 0.4) * 0.4 + (works.fortress ? 0.2 : 0) + (works.fortifiedPass ? 0.18 : 0), 0, 1),
        movementBurden: clamp(0.2 + slope * 0.5 + Math.max(0, h - 0.5) * 0.3 - (works.road ? 0.2 : 0), 0, 1),
        movementFactor: clamp(movementFactor, 0.34, 1),
        avalanche: clamp(snowCover * 0.5 + slope * 0.2, 0, 1),
        supply: clamp(0.55 + slope * 0.34 + snowCover * 0.14 - (works.road ? 0.18 : 0), 0, 1),
        mountainExperience: clamp(0.18 + Math.max(0, h - 0.4) * 0.3 + (works.terraced ? 0.08 : 0) + (works.road ? 0.06 : 0), 0, 0.7),
        pass: Boolean(works.fortifiedPass),
        height: h,
    };
}

// Compact volcanic defence and hazard values used by combat. The profile is
// generated once per tile and cached for the current day and works revision;
// no per-tick object graph is retained.
export function getVolcanoTacticsAt(x, y) {
    if ((state.worldOptions?.climate || "temperate") !== "volcanic") return null;
    const point = readTile(x, y);
    if (!point) return null;
    const key = (Number(state.worldSeed) || 0) + ":" + point.x + ":" + point.y
        + ":" + Math.floor(Number(state.dayOfYear) || 0) + ":" + (Number(state.volcanoWorks?.revision) || 0);
    const cached = volcanoTacticsCache.get(key);
    if (cached !== undefined) return cached;
    const terrain = sampleTerrain(point.x, point.y);
    const profile = volcanoProfileAt(point.x + 0.5, point.y + 0.5, {
        seed: Number(state.worldSeed) || 1, moisture: terrain.moisture,
        temperature: terrain.temperature, height: terrain.height,
        climate: "volcanic", seaLevel: Number(state.seaLevel) || 0.33,
        dayOfYear: Number(state.dayOfYear) || 0, year: Number(state.year) || 1,
        weather: state.weather || "clear", wind: 1, use: volcanoWorkUseAt(point.x, point.y),
    });
    const result = {
        defenceBonus: Number(profile.hazards.defence) || 0,
        movementFactor: Number(profile.hazards.movement) || 1,
        volcanicExperience: 0.14 + (Number(profile.landform.oldLava) || 0) * 0.18
            + (profile.use?.observatory ? 0.14 : 0) + (profile.use?.road ? 0.06 : 0),
        lava: Number(profile.hazards.lava) || 0,
        toxicGas: Number(profile.hazards.toxicGas) || 0,
        rockfall: Number(profile.hazards.rockfall) || 0,
        ash: Number(profile.hazards.ash) || 0,
        earthquake: Number(profile.hazards.earthquake) || 0,
        warning: Number(profile.hazards.warning) || 0,
        height: Number(profile.height) || 0,
    };
    if (volcanoTacticsCache.size >= MOVEMENT_CACHE_LIMIT) volcanoTacticsCache.clear();
    volcanoTacticsCache.set(key, result);
    return result;
}

// Placement, forester range checks and field surveys only need the raw
// geography columns. Building a full forest stand for those callers was pure
// waste: site checks ask for four numbers, not species, snow, sight or goods.
// A compact resource reading for the open field. It follows the same height,
// moisture and river field the chunk bake uses, so a forester or quarry placed
// beyond the old edge sees the ground that the player can see.
export function getFrontierResourceNodeAt(tx, ty) {
    if (!frontierEnabled() || frontierInLegacy(tx, ty)) return null;
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || Math.abs(tx) > FRONTIER_LIMIT || Math.abs(ty) > FRONTIER_LIMIT) return null;
    let reading;
    try {
        reading = frontierResourceReading(tx, ty);
    } catch {
        // A broken optional chunk must not make placement fail; the continuous
        // field remains the fallback authority.
        const sample = sampleFrontier(tx + 0.5, ty + 0.5);
        reading = {
            h: sample.h, m: sample.m, sea: sample.sea,
            river: sample.river, lake: sample.lake,
            fertility: (sample.fertility || 0), vegetation: 0.5, habitat: 0.5,
        };
    }
    const land = reading.h >= reading.sea;
    const forest = land && reading.h < 0.80 && reading.m > 0.30
        ? Math.round(clamp((reading.m - 0.28) * 1.9, 0, 1) * 0.60 * 70
            + clamp(reading.vegetation, 0, 1) * 0.40 * 70) : 0;
    const stone = land && reading.h > 0.66
        ? Math.round(clamp((reading.h - 0.64) * 3.2, 0, 1) * 90) : 0;
    const baseFertility = land
        ? Math.round(clamp(reading.fertility * 100 + (reading.m - 0.5) * 12, 0, 100)) : 0;
    // Once the regional ledger holds this chunk, the live tile readings follow
    // the same ecology the abstract pass simulated (forest stock, soil/fertility,
    // stone deposits and water). Before that they stay at the seed baseline.
    const cx = Math.floor(tx / FRONTIER_CHUNK), cy = Math.floor(ty / FRONTIER_CHUNK);
    const rec = state.regional?.chunks?.[cx + "," + cy] || null;
    let forestRatio = 1, stoneRatio = 1, fertility = baseFertility;
    let water = land && (reading.river > 0.2 || reading.lake > 0.25 || reading.h < reading.sea + 0.02) ? 1 : 0;
    if (rec && land) {
        const ratio = chunkBaselineRatio(cx, cy);
        forestRatio = clamp(rec.forest / Math.max(1, ratio.forest), 0.12, 1.15);
        stoneRatio = clamp((Number(rec.resources?.stone) || 0) / Math.max(1, ratio.stone), 0.15, 1.25);
        fertility = Math.round(clamp(Number(rec.fertility) || 0, 0, 100));
        if ((Number(rec.resources?.water) || 0) > 16) water = 1;
    }
    const forestCapacity = Math.max(0, Math.round(forest));
    const forestStock = Math.max(0, Math.round(forest * clamp(forestRatio, 0, 1.15)));
    const stoneCapacity = Math.max(0, Math.round(stone));
    const stoneStock = Math.max(0, Math.round(stone * stoneRatio));
    return {
        x: tx, y: ty, forest: forestStock, forestStock, forestCapacity,
        stockRatio: forestCapacity > 0 ? forestStock / forestCapacity : 0,
        stone: stoneStock, stoneStock, stoneCapacity, fertility,
        water, waterAccess: Boolean(water), soil: rec ? Math.round(clamp(rec.soil, 0, 100)) : baseFertility,
        habitat: Math.round(clamp(reading.habitat || 0, 0, 1) * 100),
        frontier: true,
    };
}

// Seed-only chunk baseline values used to translate a regional absolute stock
// into a local per-tile ratio.
function chunkBaselineRatio(cx, cy) {
    const row = chunkBaseline(cx, cy);
    return { forest: Math.max(1, Number(row.forest) || 1), stone: Math.max(1, Number(row.resources?.stone) || 1) };
}

export function getResourceSiteAt(x, y) {
    const point = readTile(x, y);
    if (!point) return getFrontierResourceNodeAt(Math.floor(Number(x)), Math.floor(Number(y)));
    const geo = ensureGeography(), i = point.index;
    return {
        x: point.x, y: point.y,
        forest: geo.forestStock[i], stone: geo.stoneStock[i],
        water: Boolean(geo.waterAccess[i]), fertility: geo.fertility[i],
    };
}

export function getForestStockAt(x, y) {
    const point = readTile(x, y);
    if (!point) {
        const frontier = getFrontierResourceNodeAt(Math.floor(Number(x)), Math.floor(Number(y)));
        return frontier ? {
            x: frontier.x, y: frontier.y,
            forestStock: frontier.forestStock, forestCapacity: frontier.forestCapacity,
            frontier: true,
        } : null;
    }
    const geo = ensureGeography(), i = point.index;
    return {
        x: point.x, y: point.y,
        forestStock: geo.forestStock[i], forestCapacity: geo.forestCapacity[i],
    };
}

// Shared node composer used by the legacy pixel grid and the analytic
// frontier. Both paths expose the same stand, goods, fauna, geology and work
// fields so every player action (survey, fell, gather, plant, quarry) behaves
// the same on either side of the old map edge.
function composeResourceNode(values) {
    const point=values.point;
    const forestStock=values.forestStock||0,forestCapacity=values.forestCapacity||0;
    const stoneStock=values.stoneStock||0,stoneCapacity=values.stoneCapacity||0;
    const waterAccess=values.waterAccess||0,fertility=values.fertility||0;
    const seed=values.seed||1,frontier=Boolean(values.frontier);
    const succession=values.succession||null,stewardship=values.stewardship||null;
    // Tundra scrub keeps one identity even when the shared succession model
    // adds a windthrow or snowbreak history: the player must never see a
    // "Drought-stressed Pine" label on a treeless tundra tile.
    const climateKey=state.worldOptions?.climate||"temperate";
    const tundraScrub=climateKey==="tundra"&&forestCapacity>0;
    const savannaWoodland=climateKey==="savanna"&&forestCapacity>0;
    let forestType=tundraScrub?"subalpine-scrub":savannaWoodland?"savanna-woodland":forestTypeFromIndex(values.forestKind||0);
    let forestDefinition=forestType?FOREST_TYPES[forestType]:null;
    const forestAgeIndex=Number(values.forestAge||0);
    let snowDepth=0,snowDepthCm=0,exposure=0,fireRisk=0,pestRisk=0,monoculture=0;
    let visibility=0,sightStrength=0,workFactor=0,browsingPressure=0,predatorPressure=0,structure=null;
    let diversity=0,sightRadius=0,windExposure=0,wetness=0,deadwood=0,treeline=false;
    // Keep the full stand on the node. Fauna, gathering and surveys all ask for
    // the same tile immediately afterwards; without this reference every call
    // rebuilt the identical deterministic stand a second time.
    let forestStand=null;
    if(forestDefinition||(frontier&&forestCapacity>0)){
        const terrain=sampleTerrain(point.x,point.y);
        const climate=state.worldOptions?.climate||"temperate";
        const stand=forestStand=forestStandAt(point.x+0.5,point.y+0.5,{
            seed,moisture:terrain.moisture,temperature:terrain.temperature,height:terrain.height,
            climate,forests:state.worldOptions?.forests??52,
            stockRatio:forestCapacity?forestStock/forestCapacity:0,
            rockLine:BIOME.ROCK,succession,drainage:stewardship?.drainage||0,
        });
        if(frontier&&!forestType&&stand?.regionalTypeId){
            forestType=stand.regionalTypeId;
            forestDefinition=FOREST_TYPES[forestType]||null;
        }
        const snow=forestSnowDepthAt(stand,Number(state.dayOfYear)||0,climate);
        const sight=forestSightProfile(stand);
        sightStrength=sight.strength;
        snowDepth=snow.depth;snowDepthCm=snow.cm;
        exposure=Number(stand.exposure)||0;fireRisk=Number(stand.fireRisk)||0;
        pestRisk=Number(stand.pestRisk)||0;monoculture=Number(stand.monoculture)||0;
        visibility=Number(stand.visibility)||0;browsingPressure=Number(stand.browsingPressure)||0;
        predatorPressure=Number(stand.predatorPressure)||0;structure=stand.structure||null;
        diversity=Number(stand.speciesDiversity)||0;sightRadius=Number(stand.sightRadius)||0;
        windExposure=Number(stand.windExposure)||0;wetness=Number(stand.wetness)||0;
        deadwood=Number(stand.deadwood)||0;treeline=Boolean(stand.treeline);
        // Snow and dense cover slow actual forest work: the same derived value
        // is used by gathering and shown in the forester/lumber survey.
        workFactor=clamp((1-snow.depth*0.38-(1-visibility)*0.12-(Number(stand.tropical?.hazard?.workPenalty)||0)*0.55
            -(Number(stand.jungle?.hazards?.workPenalty)||0)*0.22)*(Number(stand.regionalEffects?.work)||1),0.25,1);
    }
    
    return {
        ...(frontier?{frontier:true}:{}),
        x:point.x,y:point.y,
        forestStock,forestCapacity,
        forestStand,forestStandSeed:seed,
        forestType,forestTypeLabel:tundraScrub?"Subalpine Scrub":savannaWoodland?"Savanna Woodland":(succession?.label||forestDefinition?.label||null),
        forestRegionalType:forestStand?.regionalTypeId||null,
        forestRegionalLabel:forestStand?.regionalLabel||null,
        forestRegionalShortLabel:forestStand?.regionalShortLabel||null,
        forestRegionalProfile:forestStand?.regionalProfile||null,
        forestRegionalEffects:forestStand?.regionalEffects||null,
        forestRegionalRender:forestStand?.regionalRender||null,
        forestRegionalSilhouette:forestStand?.regionalSilhouette||null,
        forestRegionalCharacter:forestStand?.regionalCharacter||null,
        forestRegionalSignature:forestStand?.regionalSignature||null,
        forestRegionalSignatureLabel:forestStand?.regionalSignatureLabel||null,
        forestRegionalBountySeason:forestStand?.regionalBountySeason??null,
        forestRegionalTransition:forestStand?.regionalTransition||null,
        forestRegionalTransitionId:forestStand?.regionalTransitionId||null,
        forestRegionalTransitionLabel:forestStand?.regionalTransitionLabel||null,
        forestRegionalTransitionShare:forestStand?.regionalTransitionShare||0,
        forestSuccession:succession,forestDisturbance:succession&&!succession.recovered?succession.kind:null,
        forestSuccessionStage:succession?.stage||null,forestSuccessionAge:succession?.age??null,
        forestStewardship:stewardship,forestDrained:Boolean(stewardship.drained),forestDrainDay:stewardship.drainDay,
        forestDrainage:stewardship.drainage,forestFirebreak:Boolean(stewardship.firebreak),
        forestFirebreakUntil:stewardship.firebreakUntil,forestRestoredDay:stewardship.restoredDay,
        forestAge:forestAgeIndex?["young","mature","ancient"][forestAgeIndex-1]||null:null,
        forestSpecies:forestStand?forestStand.species.map(entry=>entry.id)
            :forestDefinition?Object.keys(forestDefinition.species):[],
        forestDynamics:forestStand?.dynamics||null,
        forestWorking:forestStand?.dynamics?.working||null,
        forestMixtureClass:forestStand?.dynamics?.composition?.mixtureClass||null,
        forestPhase:forestStand?.dynamics?.age?.phase||null,
        forestPioneerShare:forestStand?.dynamics?.composition?.pioneerShare??null,
        forestClimaxShare:forestStand?.dynamics?.composition?.climaxShare??null,
        forestSeedBank:forestStand?.dynamics?.regeneration?.seedBank??null,
        forestMotherTrees:forestStand?.dynamics?.regeneration?.motherTrees??null,
        forestGeneticDiversity:forestStand?.dynamics?.regeneration?.geneticDiversity??null,
        forestDiseaseResistance:forestStand?.dynamics?.health?.diseaseResistance??null,
        forestSiteFitness:forestStand?.dynamics?.health?.siteFitness??null,
        forestSilviculturalSystem:forestStand?.dynamics?.silviculture?.system||null,
        forestRegenerationFactor:forestStand?.dynamics?.regeneration?.factor??null,
        forestRootDepth:forestStand?.dynamics?.soil?.rootDepth??null,
        forestWaterUptake:forestStand?.dynamics?.soil?.waterUptake??null,
        forestDecomposition:forestStand?.dynamics?.soil?.decomposition??null,
        forestHumusForm:forestStand?.dynamics?.soil?.humusForm||null,
        forestMycorrhiza:forestStand?.dynamics?.soil?.mycorrhiza??null,
        forestLianaCover:forestStand?.dynamics?.structure?.lianaCover??null,
        forestEpiphyteCover:forestStand?.dynamics?.structure?.epiphyteCover??null,
        forestHerbLayer:forestStand?.dynamics?.structure?.herbLayer??null,
        forestMedicinalHerbs:forestStand?.dynamics?.structure?.medicinalHerbs??null,
        forestGapAge:forestStand?.dynamics?.structure?.gapAge??null,
        forestLightWoodland:forestStand?.dynamics?.structure?.lightWoodland??false,
        forestRegime:forestStand?.dynamics?.hazard?.regime?.label||null,
        forestRegimeFire:forestStand?.dynamics?.hazard?.regime?.fire??null,
        forestRegimeWind:forestStand?.dynamics?.hazard?.regime?.wind??null,
        forestGoods:forestStand?[...forestStand.goods]:forestDefinition?[...new Set([...forestDefinition.goods,"timber","firewood"])]:[],
        forestFauna:forestStand?[...forestStand.fauna]:forestDefinition?[...forestDefinition.fauna]:[],
        forestSnowDepth:snowDepth,forestSnowDepthCm:snowDepthCm,
        forestExposure:exposure,forestFireRisk:fireRisk,forestPestRisk:pestRisk,forestMonoculture:monoculture,
        forestVisibility:visibility,forestSightStrength:sightStrength,forestWorkFactor:workFactor,
        forestSpeciesDiversity:diversity,forestSightRadius:sightRadius,
        forestWindExposure:windExposure,forestWetness:wetness,forestDeadwood:deadwood,forestTreeline:treeline,
        forestBrowsingPressure:browsingPressure,forestPredatorPressure:predatorPressure,
        forestStructure:structure,
        forestMixed:Boolean(forestStand?.mixed),forestMixture:forestStand?.mixture||null,
        forestTropical:Boolean(forestStand?.tropical),forestTropicalSummary:forestStand?.tropical?.summary||null,
        forestTropicalFeatures:forestStand?.tropical?.features||null,
        forestJungle:forestStand?.jungle||null,
        forestJunglePoints:forestStand?.jungle?.features||null,
        forestJungleNavigation:forestStand?.jungle?.navigation||null,
        forestJungleLandscape:forestStand?.jungle?.landscape||null,
        forestJungleResources:forestStand?.jungle?.resources||null,
        forestJungleFauna:forestStand?.jungle?.fauna||null,
        forestJungleHazards:forestStand?.jungle?.hazards||null,
        forestHazard:forestStand?.tropical?.hazard||null,
        forestLandUse:forestStand?.tropical?.landUse||null,
        forestWater:forestStand?.tropical?.water||null,
        stoneStock,stoneCapacity,
        waterAccess:Boolean(waterAccess),fertility
    };
}

export function getResourceNodeAt(x,y){
    const point=readTile(x,y);
    if(!point){
        const frontier=getFrontierResourceNodeAt(Math.floor(Number(x)),Math.floor(Number(y)));
        if(!frontier)return null;
        const succession=forestSuccessionAt(frontier.x,frontier.y);
        const stewardship=forestStewardshipAt(frontier.x,frontier.y);
        return composeResourceNode({
            point:{x:frontier.x,y:frontier.y},
            forestStock:frontier.forestStock,forestCapacity:frontier.forestCapacity,
            stoneStock:frontier.stoneStock??frontier.stone,stoneCapacity:frontier.stoneCapacity??0,
            waterAccess:frontier.water?1:0,fertility:frontier.fertility,
            seed:Number(state.worldSeed)||1,forestKind:0,forestAge:0,
            succession,stewardship,frontier:true,
        });
    }
    const geo=ensureGeography(),i=point.index;
    return composeResourceNode({
        point,
        forestStock:geo.forestStock[i],forestCapacity:geo.forestCapacity[i],
        stoneStock:geo.stoneStock[i],stoneCapacity:geo.stoneCapacity[i],
        waterAccess:geo.waterAccess[i],fertility:geo.fertility[i],
        seed:geo.seed,forestKind:geo.forestKind?.[i]||0,forestAge:geo.forestAge?.[i]||0,
        succession:forestSuccessionAt(point.x,point.y),
        stewardship:forestStewardshipAt(point.x,point.y),
        frontier:false,
    });
}

export function findNearestResourceNode(type,x,y,radius=8){
    const origin=readTile(x,y);
    if(!origin){
        // Frontier camps and foragers search the analytic field around their
        // own tile with the same radius and nearest-first tie-break as legacy.
        const ox=Math.floor(Number(x)),oy=Math.floor(Number(y));
        const frontierLimit=clamp(Math.floor(Number(radius)||0),0,64);
        if(!frontierEnabled()||frontierInLegacy(ox,oy))return null;
        let best=null,bestDistance=Infinity;
        for(let dy=-frontierLimit;dy<=frontierLimit;dy++){
            for(let dx=-frontierLimit;dx<=frontierLimit;dx++){
                const distance=dx*dx+dy*dy;
                if(distance>frontierLimit*frontierLimit||distance>=bestDistance)continue;
                const node=getFrontierResourceNodeAt(ox+dx,oy+dy);
                if(!node)continue;
                const available=type==="forest"?node.forestStock:type==="stone"?node.stoneStock:type==="water"?node.water:0;
                if(!available)continue;
                bestDistance=distance;
                best={x:ox+dx,y:oy+dy,distance:Math.sqrt(distance),available,frontier:true};
            }
        }
        return best;
    }
    const geo=ensureGeography();
    const limit=clamp(Math.floor(Number(radius)||0),0,Math.max(worldW(),worldH()));
    const minX=Math.max(0,origin.x-limit),maxX=Math.min(worldW()-1,origin.x+limit);
    const minY=Math.max(0,origin.y-limit),maxY=Math.min(worldH()-1,origin.y+limit);
    let best=null,bestDistance=Infinity;
    for(let ty=minY;ty<=maxY;ty++){
        for(let tx=minX;tx<=maxX;tx++){
            const i=tileIndex(tx,ty);
            const available=type==="forest"?geo.forestStock[i]:type==="stone"?geo.stoneStock[i]:type==="water"?geo.waterAccess[i]:0;
            if(!available)continue;
            const dx=tx-origin.x,dy=ty-origin.y,distance=dx*dx+dy*dy;
            if(distance>limit*limit||distance>=bestDistance)continue;
            bestDistance=distance;
            best={x:tx,y:ty,distance:Math.sqrt(distance),available};
        }
    }
    return best;
}

function extract(type,x,y,amount){
    const point=readTile(x,y);
    const requested=Math.floor(Number(amount));
    if(!point||!Number.isFinite(requested)||requested<1)return 0;
    const geo=ensureGeography();
    const stock=type==="forest"?geo.forestStock:geo.stoneStock;
    const before=stock[point.index];
    const taken=Math.min(stock[point.index],requested);
    stock[point.index]=Math.max(0,Math.floor(stock[point.index]-taken+1e-9));
    if(type==="forest")noteForestVisualChange(before,geo.forestCapacity[point.index],stock[point.index]);
    return taken;
}
// Frontier harvests write the same regional chunk ledger that the annual
// simulation and the resource inspector read. One density point in the chunk
// record scales every local tile stock proportionally; the delta below is the
// exact share that changes this tile by the requested amount, so a player's
// felling or gathering is visible at once and persists in regional state.
function frontierChunkForMutation(x,y){
    if(!frontierEnabled())return null;
    const tx=Math.floor(Number(x)),ty=Math.floor(Number(y));
    if(!Number.isInteger(tx)||!Number.isInteger(ty)||frontierInLegacy(tx,ty))return null;
    if(Math.abs(tx)>FRONTIER_LIMIT||Math.abs(ty)>FRONTIER_LIMIT)return null;
    const cx=Math.floor(tx/FRONTIER_CHUNK),cy=Math.floor(ty/FRONTIER_CHUNK);
    return ensureRegionalChunk(cx,cy);
}
function harvestFrontierForest(x,y,amount){
    const rec=frontierChunkForMutation(x,y);
    const requested=Math.floor(Number(amount));
    if(!rec||!Number.isFinite(requested)||requested<1)return 0;
    const node=getFrontierResourceNodeAt(Math.floor(x),Math.floor(y));
    if(!node||node.forestCapacity<=0||node.forestStock<=0)return 0;
    const baseline=chunkBaseline(rec.cx,rec.cy);
    const taken=Math.min(node.forestStock,requested);
    if(taken<=0)return 0;
    const densityDelta=taken*Math.max(1,Number(baseline.forest)||1)/Math.max(1,node.forestCapacity);
    rec.forest=clamp(Number(rec.forest)-densityDelta,0,Math.max(0,Number(rec.forestCapacity)||100));
    rec.resources=rec.resources||{};
    if(Number.isFinite(Number(rec.resources.timber))){
        rec.resources.timber=clamp(Number(rec.resources.timber)-densityDelta*0.94,0,100);
    }
    return taken;
}
function extractFrontierStone(x,y,amount){
    const rec=frontierChunkForMutation(x,y);
    const requested=Math.floor(Number(amount));
    if(!rec||!Number.isFinite(requested)||requested<1)return 0;
    const node=getFrontierResourceNodeAt(Math.floor(x),Math.floor(y));
    if(!node||node.stoneCapacity<=0||node.stoneStock<=0)return 0;
    const baseline=chunkBaseline(rec.cx,rec.cy);
    const taken=Math.min(node.stoneStock,requested);
    if(taken<=0)return 0;
    const densityDelta=taken*Math.max(1,Number(baseline.resources?.stone)||1)/Math.max(1,node.stoneCapacity);
    rec.resources=rec.resources||{};
    rec.resources.stone=clamp(Number(rec.resources.stone)-densityDelta,0,100);
    return taken;
}
function plantFrontierForest(x,y,amount){
    const rec=frontierChunkForMutation(x,y);
    const requested=Math.floor(Number(amount));
    if(!rec||!Number.isFinite(requested)||requested<1)return 0;
    const node=getFrontierResourceNodeAt(Math.floor(x),Math.floor(y));
    if(!node||node.forestCapacity<=0)return 0;
    const missing=Math.max(0,node.forestCapacity-node.forestStock);
    const planted=Math.min(missing,requested);
    if(planted<=0)return 0;
    const baseline=chunkBaseline(rec.cx,rec.cy);
    const densityDelta=planted*Math.max(1,Number(baseline.forest)||1)/Math.max(1,node.forestCapacity);
    rec.forest=clamp(Number(rec.forest)+densityDelta,0,Math.max(0,Number(rec.forestCapacity)||100));
    rec.resources=rec.resources||{};
    if(Number.isFinite(Number(rec.resources.timber))){
        rec.resources.timber=clamp(Number(rec.resources.timber)+densityDelta*0.94,0,100);
    }
    return planted;
}

export function harvestForest(x,y,amount){
    // 1.2.23.1.182/.199: a consecrated grove is a real protected island. The
    // shared harvest path refuses it for every caller (works, thinning, fire
    // breaks and direct harvests), without adding a second resource ledger.
    if(sacredGroveTileAt(x,y))return 0;
    if(!readTile(x,y))return harvestFrontierForest(x,y,amount);
    return extract("forest",x,y,amount);
}
export function extractStone(x,y,amount){
    if(!readTile(x,y))return extractFrontierStone(x,y,amount);
    return extract("stone",x,y,amount);
}

// A hazard converts the physical resource tile, not only a ledger counter.
// Capacities are lowered as well as stock, so regrowth cannot quietly restore a
// lava field or a washed-out quarry. The change is written as a sparse capacity
// delta in the save and survives an exact load.
export function damageHazardNodeAt(x,y,kind){
    const point=readTile(x,y);
    if(!point)return null;
    let geo;
    try{geo=ensureGeography();}catch{return null;}
    const i=point.index;
    const forestCapacityBefore=geo.forestCapacity[i]||0;
    const forestStockBefore=geo.forestStock[i]||0;
    const stoneCapacityBefore=geo.stoneCapacity[i]||0;
    const stoneStockBefore=geo.stoneStock[i]||0;
    const fertilityBefore=geo.fertility[i]||0;
    let forestCapacity=forestCapacityBefore;
    let forestStock=forestStockBefore;
    let stoneCapacity=stoneCapacityBefore;
    let stoneStock=stoneStockBefore;
    let fertility=fertilityBefore;
    if(kind==="lava"||kind==="lost"){
        forestCapacity=0;forestStock=0;stoneCapacity=0;stoneStock=0;
        fertility=0;geo.waterAccess[i]=0;
    }else if(kind==="burnt"){
        forestCapacity=Math.floor(forestCapacityBefore*0.18);
        forestStock=0;
        fertility=Math.max(0,Math.floor(fertilityBefore*0.42));
    }else if(kind==="flooded"){
        forestCapacity=Math.floor(forestCapacityBefore*0.55);
        forestStock=0;
        stoneCapacity=Math.floor(stoneCapacityBefore*0.55);
        stoneStock=0;
        fertility=Math.min(100,fertilityBefore+4);
        geo.waterAccess[i]=1;
    }else{
        return null;
    }
    if(forestCapacity!==forestCapacityBefore){geo.forestCapacity[i]=forestCapacity;noteForestVisualChange(forestStockBefore,forestCapacityBefore,forestStock);}
    geo.forestStock[i]=forestStock;
    if(stoneCapacity!==stoneCapacityBefore)geo.stoneCapacity[i]=stoneCapacity;
    geo.stoneStock[i]=stoneStock;
    geo.fertility[i]=fertility;
    return {
        x:point.x,y:point.y,kind,
        forestCapacityLost:Math.max(0,forestCapacityBefore-forestCapacity),
        forestStockLost:Math.max(0,forestStockBefore-forestStock),
        stoneCapacityLost:Math.max(0,stoneCapacityBefore-stoneCapacity),
        stoneStockLost:Math.max(0,stoneStockBefore-stoneStock),
        fertilityLost:Math.max(0,fertilityBefore-fertility),
    };
}

export function plantForestAt(x,y,amount=1){
    const point=readTile(x,y);
    const requested=Math.floor(Number(amount));
    if(!point)return plantFrontierForest(x,y,requested);
    if(!Number.isFinite(requested)||requested<1)return 0;
    const geo=ensureGeography();
    const before=geo.forestStock[point.index];
    const missing=geo.forestCapacity[point.index]-before;
    const planted=Math.min(missing,requested);
    if(planted>0){
        geo.forestStock[point.index]+=planted;
        noteForestVisualChange(before,geo.forestCapacity[point.index],geo.forestStock[point.index]);
    }
    return planted;
}

// `options.slice`/`options.slices` let the simulation process one contiguous
// share of the map per day instead of a full-world pass. A 400-day cycle sliced
// into 400 daily pieces preserves the same one-stock-per-25-days average while
// keeping the per-tick cost bounded even on a colossal realm. A caller without
// options still gets the original whole-map pass.
export function regrowForests(days=1,options={}){
    const elapsed=Number(days);
    if(!Number.isFinite(elapsed)||elapsed<=0)return 0;
    const geo=ensureGeography(),baseGrowth=Math.max(0,Math.floor(elapsed/25));
    if(!baseGrowth)return 0;
    let restored=0;
    const count=cellCount(),W=worldW(),H=worldH();
    const slices=Math.max(1,Math.floor(Number(options?.slices)||1));
    const slice=Math.min(slices-1,Math.max(0,Math.floor(Number(options?.slice)||0)));
    const start=slices>1?Math.floor(count*slice/slices):0;
    const end=slices>1?Math.floor(count*(slice+1)/slices):count;
    const resolution=Math.max(1,Number(state.terrainResolution)||1);
    const mapW=Number(state.terrainPixW)||0,mapH=Number(state.terrainPixH)||0;
    const climate=state.worldOptions?.climate||"temperate";
    const forests=state.worldOptions?.forests??52;
    for(let i=start;i<end;i++){
        const missing=geo.forestCapacity[i]-geo.forestStock[i];
        if(missing<=0)continue;
        const x=i%W,y=Math.floor(i/W);
        const px=mapW?clamp(Math.floor((x+0.5)*resolution),0,mapW-1):0;
        const py=mapH?clamp(Math.floor((y+0.5)*resolution),0,mapH-1):0;
        const mapIndex=py*mapW+px;
        const stewardship=forestStewardshipAt(x,y);
        const stand=forestStandAt(x+0.5,y+0.5,{
            seed:Number(state.worldSeed)||1,
            moisture:Number(state.moistureMap?.[mapIndex])||0.55,
            temperature:Number(state.temperatureMap?.[mapIndex])||0.55,
            height:Number(state.heightMap?.[mapIndex])||0.55,
            climate,forests,stockRatio:geo.forestStock[i]/Math.max(1,geo.forestCapacity[i]),rockLine:0.92,
            succession:forestSuccessionAt(x,y),drainage:stewardship.drainage,
        });
        // Regrowth uses the shared model's regeneration envelope, including
        // its erosion penalty. A closed, species-rich stand still recovers
        // fastest; a bare, erodible cutover keeps a slower climb to canopy.
        const regeneration=forestRegenerationFor(stand);
        const amount=Math.min(missing,Math.max(1,Math.round(baseGrowth*regeneration.factor
            *(1-Math.min(0.35,regeneration.erosionPenalty*0.15)))));
        geo.forestStock[i]+=amount;
        restored+=amount;
    }
    return restored;
}

export function serializeResourceGeography(){
    const geo=ensureGeography();
    const forest=[],stone=[],forestCapacity=[],stoneCapacity=[];
    const count=cellCount();
    for(let i=0;i<count;i++){
        const forestCapacityChanged=Boolean(geo.forestCapacityBase&&geo.forestCapacity[i]!==geo.forestCapacityBase[i]);
        const stoneCapacityChanged=Boolean(geo.stoneCapacityBase&&geo.stoneCapacity[i]!==geo.stoneCapacityBase[i]);
        // A capacity reduction must also write its stock, even when both are
        // zero: otherwise restore leaves the generated stock above the new
        // capacity and the next save reports a phantom resource delta.
        if(geo.forestStock[i]!==geo.forestCapacity[i]||forestCapacityChanged)forest.push([i,geo.forestStock[i]]);
        if(geo.stoneStock[i]!==geo.stoneCapacity[i]||stoneCapacityChanged)stone.push([i,geo.stoneStock[i]]);
        if(forestCapacityChanged)forestCapacity.push([i,geo.forestCapacity[i]]);
        if(stoneCapacityChanged)stoneCapacity.push([i,geo.stoneCapacity[i]]);
    }
    // The regional ids themselves are derived from the seed and the catalog, so
    // only the model version is stored. An older snapshot without this marker
    // still restores; the marker lets a future catalog migration run before the
    // first forest tile is read.
    return {version:VERSION,forestModelVersion:FOREST_MODEL_SAVE_VERSION,forest,stone,forestCapacity,stoneCapacity};
}

export function validateResourceGeographySnapshot(snapshot, limits = {}){
    if(snapshot===undefined||snapshot===null)return true;
    if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot)||snapshot.version!==VERSION)throw new Error("Save data contains an unsupported resource geography version.");
    if(snapshot.forestModelVersion!==undefined&&Number(snapshot.forestModelVersion)!==FOREST_MODEL_SAVE_VERSION){
        throw new Error("Save data contains an unsupported forest model version.");
    }
    // A browser may validate an import before initWorld has replaced the
    // current realm's dimensions. Use the saved world's cell count when the
    // caller can prove it; the live count remains correct after restore.
    const declaredCount=Number(limits?.count);
    const count=Number.isSafeInteger(declaredCount)&&declaredCount>0?declaredCount:cellCount();
    for(const key of ["forest","stone","forestCapacity","stoneCapacity"]){
        const entries=snapshot[key];
        if(entries===undefined&&(key==="forestCapacity"||key==="stoneCapacity"))continue;
        if(!Array.isArray(entries)||entries.length>count)throw new Error("Save data contains an invalid "+key+" resource delta.");
        const seen=new Set();
        for(const entry of entries){
            if(!Array.isArray(entry)||entry.length!==2||!Number.isInteger(entry[0])||entry[0]<0||entry[0]>=count||!Number.isInteger(entry[1])||entry[1]<0||entry[1]>65535||seen.has(entry[0])){
                throw new Error("Save data contains an invalid "+key+" resource entry.");
            }
            seen.add(entry[0]);
        }
    }
    return true;
}

export function restoreResourceGeography(snapshot){
    const geo=ensureGeography();
    validateResourceGeographySnapshot(snapshot);
    if(!snapshot)return 0;
    let restored=0;
    // Capacity deltas are optional: 3.39 snapshots only carried stock. A new
    // snapshot writes them only for tiles a hazard permanently changed.
    const hasCapacity=Array.isArray(snapshot.forestCapacity)||Array.isArray(snapshot.stoneCapacity);
    geo.capacitySnapshot=hasCapacity;
    if(Array.isArray(snapshot.forestCapacity)){
        for(const [index,capacity] of snapshot.forestCapacity){
            if(capacity>geo.forestCapacityBase[index])continue;
            geo.forestCapacity[index]=capacity;restored++;
        }
    }
    if(Array.isArray(snapshot.stoneCapacity)){
        for(const [index,capacity] of snapshot.stoneCapacity){
            if(capacity>geo.stoneCapacityBase[index])continue;
            geo.stoneCapacity[index]=capacity;restored++;
        }
    }
    for(const [index,stock] of snapshot.forest){
        if(stock>geo.forestCapacity[index])continue;
        geo.forestStock[index]=stock;restored++;
    }
    for(const [index,stock] of snapshot.stone){
        if(stock>geo.stoneCapacity[index])continue;
        geo.stoneStock[index]=stock;restored++;
    }
    return restored;
}
