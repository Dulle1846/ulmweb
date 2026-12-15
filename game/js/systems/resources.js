// Resource ledger. Every resource change is validated and recorded per simulation tick.
import { state } from "../core/state.js";
import { recordResourceMovement } from "./goods-book.js";
import { noteFoodResourceChange } from "./economy-cycle.js";
export const RESOURCE_KEYS=Object.freeze(["wood","stone","gold","food"]);
export function resetIncome(){state.incomeThisTick={wood:0,stone:0,gold:0,food:0};}
export function addResource(type,amount){
    if(!RESOURCE_KEYS.includes(type)||!Number.isFinite(amount))throw new TypeError("Unknown resource or non-finite amount.");
    const before=Number(state.resources[type])||0;
    state.resources[type]=Math.max(0,before+amount);
    if(type==="food")noteFoodResourceChange(state.resources[type]-before);
    state.incomeThisTick[type]=(Number(state.incomeThisTick[type])||0)+(state.resources[type]-before);
}
// One affordability rule for the whole game. The simulation and every button
// that shows a cost must agree, or a typo in a cost key makes a button look
// affordable while the pay call refuses it. Unknown keys, non-finite amounts
// and negative amounts are unaffordable everywhere.
export function hasResourcesFor(cost){
    if(!cost)return true;
    return Object.entries(cost).every(([resource,amount])=>{
        const need=Number(amount);
        if(!RESOURCE_KEYS.includes(resource)||!Number.isFinite(need)||need<0)return false;
        return (Number(state.resources?.[resource])||0)>=need;
    });
}
export function canAfford(card){
    if(!card||!card.cost)return false;
    return hasResourcesFor(card.cost);
}
export function payForCard(card){
    if(!canAfford(card))return false;
    for(const [resource,amount] of Object.entries(card.cost||{}))addResource(resource,-amount);
    const foodCost=Number(card.cost?.food||0);
    if(foodCost>0)recordResourceMovement("food",-foodCost,"card-cost",{from:{kind:"realm",id:"royal-stores"},to:{kind:"card",id:String(card.id||card.uid||"card")}});
    return true;
}
