import test,{beforeEach} from "node:test";
import assert from "node:assert/strict";
import {resetState,state} from "../js/core/state.js";
import {TYPE} from "../js/core/types.js";
import {spawnEntity} from "../js/world/entities.js";
import {canAccommodateVillagers,getHousingSnapshot,getHouseholdSnapshot,normalizeHouseholdAssignments,updatePopulation,getPopulationGrowthGate,getPopulationGrowthAllowance} from "../js/systems/population.js";

beforeEach(()=>{
    resetState();
    state.year=2;
    state.tick=400;
    state.morale=72;
    state.resources.food=100;
});

test("housing capacity follows four residents per living house",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    spawnEntity(42,40,TYPE.HOUSE);
    for(let index=0;index<7;index++)spawnEntity(40+index,42,TYPE.VILLAGER);
    const housing=getHousingSnapshot();
    assert.equal(housing.houses,2);
    assert.equal(housing.population,7);
    assert.equal(housing.capacity,8);
    assert.equal(housing.available,1);
    assert.equal(canAccommodateVillagers(1),true);
    assert.equal(canAccommodateVillagers(2),false);
    assert.equal(canAccommodateVillagers(-1),false);
    assert.equal(canAccommodateVillagers(NaN),false);
});

test("a supported settlement fills available housing without exceeding it",()=>{
    const house=spawnEntity(40,40,TYPE.HOUSE);
    for(let index=0;index<3;index++)spawnEntity(41+index,40,TYPE.VILLAGER);
    const newcomer=updatePopulation();
    assert.ok(newcomer);
    assert.equal(newcomer.type,TYPE.VILLAGER);
    assert.deepEqual(newcomer.home,{x:house.x,y:house.y});
    assert.equal(getHousingSnapshot().population,4);
    assert.equal(state.economy.populationGrowth,1);
    assert.equal(state.economy.lastGrowthYear,2);
    assert.equal(updatePopulation(),null);
    assert.equal(getHousingSnapshot().population,4);
});

test("a supported settlement can welcome two residents in one year",()=>{
    const first=spawnEntity(40,40,TYPE.HOUSE);
    const second=spawnEntity(50,40,TYPE.HOUSE);
    spawnEntity(41,40,TYPE.VILLAGER).home={x:first.x,y:first.y};
    spawnEntity(51,40,TYPE.VILLAGER).home={x:second.x,y:second.y};
    const newcomer=updatePopulation();
    assert.ok(newcomer);
    assert.equal(getHousingSnapshot().population,4);
    assert.equal(state.economy.populationGrowth,2);
    assert.equal(state.economy.growthThisYear,2);
    assert.equal(updatePopulation(),null);
});

test("overcrowding prevents yearly growth without exceeding housing capacity",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    for(let index=0;index<4;index++)spawnEntity(41+index,40,TYPE.VILLAGER);
    assert.equal(updatePopulation(),null);
    assert.equal(getHousingSnapshot().population,4);
    assert.equal(state.economy.populationGrowth,0);
});

test("food shortage and low morale prevent household growth",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    spawnEntity(41,40,TYPE.VILLAGER);
    state.resources.food=0;
    assert.equal(updatePopulation(),null);
    assert.equal(state.economy.populationGrowth,0);
    state.year=3;
    state.morale=20;
    state.resources.food=100;
    assert.equal(updatePopulation(),null);
    assert.equal(state.economy.populationGrowth,0);
});

test("the growth gate names the blocking need instead of failing silently",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    spawnEntity(41,40,TYPE.VILLAGER);
    assert.equal(getPopulationGrowthGate().ok,true);
    state.city={enabled:true,needs:{summary:{water:1,safety:0.2,food:1,satisfaction:0.9}}};
    const safety=getPopulationGrowthGate();
    assert.equal(safety.ok,false);
    assert.equal(safety.reason,"Local safety is too low");
    state.city.needs.summary.safety=1;
    state.city.needs.summary.water=0.1;
    assert.equal(getPopulationGrowthGate().reason,"No reliable water coverage");
    state.resources.food=0;
    assert.equal(getPopulationGrowthGate().reason,"The food reserve is below the growth floor");
});

test("a mature healthy settlement can absorb a third resident",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    spawnEntity(41,40,TYPE.VILLAGER);
    state.year=10;
    state.resources.food=200;
    state.city={enabled:true,needs:{summary:{water:0.8,safety:0.8,food:1,satisfaction:0.8}}};
    assert.equal(getPopulationGrowthAllowance(),3);
    state.resources.food=1;
    assert.equal(getPopulationGrowthAllowance(),2);
    state.resources.food=200;
    state.city.needs.summary.water=0.2;
    assert.equal(getPopulationGrowthAllowance(),2);
});

test("the growth gate reports full housing before it reports a service shortage",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    for(let index=0;index<4;index++)spawnEntity(41+index,40,TYPE.VILLAGER);
    state.city={enabled:true,needs:{summary:{water:0,safety:0,food:0,satisfaction:0}}};
    assert.equal(getPopulationGrowthGate().reason,"No free housing");
});

test("legacy workplace-based home anchors are migrated into balanced households",()=>{
    const first=spawnEntity(40,40,TYPE.HOUSE);
    const second=spawnEntity(50,40,TYPE.HOUSE);
    for(let index=0;index<7;index++){
        const villager=spawnEntity(40+index,43,TYPE.VILLAGER);
        villager.home={x:35,y:35};
        villager.anchor={x:35,y:35};
    }
    const snapshot=normalizeHouseholdAssignments();
    assert.equal(snapshot.households,2);
    assert.equal(snapshot.housed,7);
    assert.equal(snapshot.unhoused,0);
    assert.deepEqual(snapshot.homes.map(home=>home.residents).sort((a,b)=>b-a),[4,3]);
    for(const villager of state.entities.filter(entity=>entity.type===TYPE.VILLAGER)){
        assert.ok([first,second].some(house=>villager.home.x===house.x&&villager.home.y===house.y));
        assert.equal(villager.householdId,`house:${villager.home.x}:${villager.home.y}`);
        assert.deepEqual(villager.anchor,villager.home);
    }
});

test("household repair leaves an explicit ageing year alone and only fills a missing one",()=>{
    spawnEntity(40,40,TYPE.HOUSE);
    const keepsNull=spawnEntity(41,43,TYPE.VILLAGER);
    keepsNull.home={x:35,y:35};
    keepsNull.lastAgedYear=null;
    const missing=spawnEntity(42,43,TYPE.VILLAGER);
    missing.home={x:35,y:35};
    delete missing.lastAgedYear;
    state.year=36;
    normalizeHouseholdAssignments();
    assert.equal(keepsNull.lastAgedYear,null,"a saved null must survive the repair so a reload stays exact");
    assert.equal(missing.lastAgedYear,36,"a legacy villager without the field still gets the current year");
});

test("new residents join the least occupied household with available capacity",()=>{
    const first=spawnEntity(40,40,TYPE.HOUSE);
    const second=spawnEntity(50,40,TYPE.HOUSE);
    for(let index=0;index<4;index++){
        const villager=spawnEntity(40+index,43,TYPE.VILLAGER);
        villager.home={x:first.x,y:first.y};
    }
    for(let index=0;index<2;index++){
        const villager=spawnEntity(50+index,43,TYPE.VILLAGER);
        villager.home={x:second.x,y:second.y};
    }
    const newcomer=updatePopulation();
    assert.ok(newcomer);
    // The yearly allowance is two residents. The first fills the second
    // cottage to three; the second newcomer also prefers it over the full
    // first cottage, so the least-occupied house ends the year at capacity.
    assert.deepEqual(newcomer.home,{x:second.x,y:second.y});
    assert.equal(getHouseholdSnapshot().homes.find(home=>home.x===second.x&&home.y===second.y).residents,4);
    assert.equal(state.economy.populationGrowth,2);
});
