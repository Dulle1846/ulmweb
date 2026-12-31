import test from "node:test";
import assert from "node:assert/strict";
import {CARD_CATEGORIES,CARD_PROTOTYPES,CARD_VARIANT_DIMENSIONS,POTENTIAL_CARD_VARIANTS,createCardVariant,createCardForCategory} from "../../js/systems/card-catalog.js";
import {EDICT_DEFINITIONS} from "../../js/systems/edicts.js";
import {CARD_DECK} from "../../js/systems/cards.js";

test("the expandable taxonomy contains five hundred distinct categories",()=>{
    assert.equal(CARD_CATEGORIES.length,500);
    assert.equal(new Set(CARD_CATEGORIES.map(item=>item.id)).size,500);
});
test("potential variants are generated on demand instead of eagerly allocated",()=>{
    assert.equal(CARD_VARIANT_DIMENSIONS.scales.length,10);
    assert.equal(CARD_VARIANT_DIMENSIONS.rarities.length,10);
    assert.equal(CARD_VARIANT_DIMENSIONS.contexts.length,10);
    assert.equal(POTENTIAL_CARD_VARIANTS,500000);
    assert.ok(CARD_PROTOTYPES.length>=15);
});
test("a card variant scales its costs and retains its prototype identity",()=>{
    const base=CARD_PROTOTYPES.find(card=>card.id==="cottage");
    const variant=createCardVariant(base,{scale:"grand",rarity:"rare",context:"frontier"});
    assert.equal(variant.category,base.category);
    assert.equal(variant.scale,"grand");
    assert.ok(variant.cost.wood>base.cost.wood);
});
test("unknown card variant dimensions are rejected",()=>{
    assert.throws(()=>createCardVariant(CARD_PROTOTYPES[0],{scale:"impossible"}),RangeError);
});

test("every category creates a playable archetype and all effects resolve",()=>{
    for(const category of CARD_CATEGORIES){
        const card=createCardForCategory(category.id);
        assert.equal(card.category,category.id);
        assert.ok(card.kind);
        if(card.kind==="effect")        assert.ok(["harvest","gold-rush","festival","supply-cache","granary-cache","apiary","vintage","clean-water","healers","quarantine","grand-festival","tax-levy","pilgrimage","road-works","dragon-tribute","omen","archive","edict"].includes(card.effect));
    }
});

test("every edict in the realm has a card that activates it",()=>{
    const playable=new Set(CARD_PROTOTYPES.filter(card=>card.effect==="edict").map(card=>card.edict));
    for(const id of Object.keys(EDICT_DEFINITIONS)){
        assert.ok(playable.has(id), "edict " + id + " is defined but no card can ever activate it");
    }
});

test("no two prototypes claim one category, so no card is silently shadowed",()=>{
    // createCardForCategory keeps the first prototype written for a category and
    // drops every later one, so a duplicate category deletes a card without any
    // error. Guard the table instead of trusting the order of the file.
    const seen=new Map();
    for(const prototype of CARD_PROTOTYPES){
        assert.equal(seen.get(prototype.category),undefined,
            "prototype " + prototype.id + " shadows " + seen.get(prototype.category) + " in category " + prototype.category);
        seen.set(prototype.category,prototype.id);
    }
});

test("every edict is reachable through the deck, not just present in the table",()=>{
    for(const id of Object.keys(EDICT_DEFINITIONS)){
        const prototype=CARD_PROTOTYPES.find(card=>card.edict===id);
        assert.ok(prototype,"edict " + id + " has no card prototype");
        const card=createCardForCategory(prototype.category);
        assert.equal(card.edict,id,
            "edict " + id + " has a prototype, but its category draws " + card.id + " instead");
    }
});

test("the deck never shows two cards under one name",()=>{
    // A category without a prototype is named after its own id, so a curated
    // prototype parked in that category's neighbour can hand the player two
    // cards with one name. The deck is what the player reads, so guard the deck.
    const seen=new Map();
    for(const card of CARD_DECK){
        assert.equal(seen.get(card.name),undefined,
            "card " + card.id + " repeats the name of " + seen.get(card.name) + ": " + card.name);
        seen.set(card.name,card.id);
    }
});

test("second-stage randomization preserves the authored base name without duplicating context",()=>{
    const prototype=createCardForCategory("blacksmiths");
    const variant=createCardVariant(prototype,{scale:"large",rarity:"rare",context:"frontier"});
    assert.equal(variant.baseName,"BLACKSMITHS");
    assert.match(variant.name,/BLACKSMITHS/);
    assert.equal((variant.name.match(/OF THE HEARTLAND/g)||[]).length,0);
    assert.equal((variant.name.match(/OF THE FRONTIER/g)||[]).length,1);
});
test("the expanded taxonomy exposes ten new thematic groups",()=>{
    const groups=new Set(CARD_CATEGORIES.map(category=>category.group));
    for(const group of ["weather","underworld","spirits","relics","botany","geology","administration","frontier","urbanism","scholarship"]){
        assert.ok(groups.has(group),group+" group is missing");
    }
});
