import test from "node:test";
import assert from "node:assert/strict";
import {resetState,state} from "../../js/core/state.js";
import {resetRandomStreams} from "../../js/core/random.js";
import {TYPE} from "../../js/core/types.js";
import {WORLD_W,WORLD_H} from "../../js/core/config.js";
import {spawnEntity} from "../../js/world/entities.js";
import {updateSimulation} from "../../js/simulation/simulation.js";

// The world is a lockstep: the same founding state and the same tick count must
// land on the same place twice. This runs the whole tick, not one system, so a
// stray Math.random or an order-dependent lookup anywhere in the day shows up
// here as a digest mismatch instead of a player noticing years later.
function buildWorld(){
    resetState();
    resetRandomStreams();
    state.hasStarted=true;
    state.isPaused=false;
    state.gameOver=false;
    state.resources={wood:5000,stone:5000,gold:5000,food:5000};
    state.terrainResolution=1;
    state.terrainPixW=WORLD_W;
    state.terrainPixH=WORLD_H;
    state.heightMap=new Float32Array(WORLD_W*WORLD_H).fill(0.5);
    state.moistureMap=new Float32Array(WORLD_W*WORLD_H).fill(0.5);
    state.explored=Array.from({length:WORLD_W},()=>Array(WORLD_H).fill(false));
    for(let i=0;i<8;i++)spawnEntity(70+(i%4)*3,70+Math.floor(i/4)*3,TYPE.HOUSE);
    for(let i=0;i<6;i++)spawnEntity(60+(i%3)*7,60+Math.floor(i/3)*7,TYPE.FARM);
    for(let i=0;i<60;i++){
        const villager=spawnEntity(64+(i%12),64+Math.floor(i/12),TYPE.VILLAGER);
        villager.home={x:70,y:70};
        villager.anchor={x:70,y:70};
        villager.jobRefreshTimer=0;
    }
}

function digest(){
    const entities=state.entities.map(entity=>[
        entity.type,
        Math.round((entity.x||0)*1000)/1000,
        Math.round((entity.y||0)*1000)/1000,
        Math.round((entity.health??0)*1000)/1000
    ]);
    const resources=Object.fromEntries(Object.entries(state.resources||{}).map(([key,value])=>[key,Math.round(Number(value||0)*1000)/1000]));
    return JSON.stringify({tick:state.tick,day:state.day,year:state.year,season:state.season,population:state.population,resources,entities});
}

test("the whole tick lands on the same state twice",()=>{
    buildWorld();
    for(let tick=0;tick<1200;tick++)updateSimulation();
    const first=digest();

    buildWorld();
    for(let tick=0;tick<1200;tick++)updateSimulation();
    const second=digest();

    assert.equal(first,second,"two identical worlds diverged over 1200 ticks");
    assert.ok(first.length>1000,"the digest must cover a real world, not an empty one");
});
