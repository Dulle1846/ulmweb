import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const root=new URL("../../",import.meta.url);

test("the wilds panel gives every survey action a thumb target on a phone",async()=>{
  const css=await readFile(new URL("css/exploration.css",root),"utf8");
  const at=css.indexOf("html body .exploration-btn,");
  assert.ok(at>0,
    "CHART, SCOUT, WATCH and TRAVEL measured 32 px tall on a 390 px phone, APPOINT 32, SEND THE PARTY 30, the ecotone steppers 26 and the SELL 1 buttons 24");
  const band=css.lastIndexOf("@media",at);
  const head=css.slice(band,band+40);
  assert.ok(head.includes("(pointer: coarse)")||head.includes("(pointer:coarse)"),
    "the taller survey action belongs to thumb devices only");
  for(const selector of [
    "html body .expedition-launch,",
    "html body .expedition-grid .command-choice,",
    "html body .expedition-controls button,",
    "html body .expedition-active button,",
    "html body .transition-survey__step,",
    "html body .special-good__sell{",
  ]){
    assert.ok(css.includes(selector),
      "a survey or goods action keeps its 24 to 32 px height without this one: "+selector);
  }
  assert.ok(css.includes("html body .expedition-controls select{min-height:44px}"),
    "the party leader and supply pickers are how a player sends a party and each measured 32 px");
  assert.ok(css.includes("min-height:44px;padding-top:0;padding-bottom:0;font-size:10.5px"),
    "the 44 px box must drop the padding that made the button short in the first place");
});
